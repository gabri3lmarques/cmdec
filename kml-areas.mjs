import { getDatabasePool } from './database.mjs';

const TABLE_NAME = 'radar_kml_areas';
const MAX_COORDINATES = 50_000;
const MAX_ALERT_BYTES = 12_000;
let schemaPromise = null;

export class KmlAreaError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'KmlAreaError';
    this.statusCode = statusCode;
  }
}

async function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const pool = getDatabasePool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ${TABLE_NAME} (
          id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
          name VARCHAR(100) NOT NULL,
          geometry_json LONGTEXT NOT NULL,
          alert_json LONGTEXT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY idx_radar_kml_areas_updated (updated_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      const alertColumn = await pool.query(`SHOW COLUMNS FROM ${TABLE_NAME} LIKE 'alert_json'`);
      if (!alertColumn.length) {
        await pool.query(`ALTER TABLE ${TABLE_NAME} ADD COLUMN alert_json LONGTEXT NULL AFTER geometry_json`);
      }
    })().catch(error => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

function parseJson(value, label) {
  try { return JSON.parse(value); }
  catch { throw new Error(`O registro de ${label} no banco contém JSON inválido.`); }
}

function validPosition(position) {
  return Array.isArray(position) && position.length >= 2
    && Number.isFinite(position[0]) && Number.isFinite(position[1])
    && position[0] >= -180 && position[0] <= 180
    && position[1] >= -90 && position[1] <= 90;
}

function validRing(ring, count) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  count.value += ring.length;
  if (count.value > MAX_COORDINATES) return false;
  if (!ring.every(validPosition)) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

function validateGeometry(geometry) {
  const count = { value: 0 };
  const validPolygon = polygon => Array.isArray(polygon) && polygon.length > 0
    && polygon.every(ring => validRing(ring, count));
  const valid = geometry?.type === 'Polygon'
    ? validPolygon(geometry.coordinates)
    : geometry?.type === 'MultiPolygon'
      ? Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 && geometry.coordinates.every(validPolygon)
      : false;
  if (!valid) throw new KmlAreaError(400, 'A geometria precisa ser um polígono válido com coordenadas fechadas.');
  return geometry;
}

function normalizeAlert(alert) {
  if (alert == null) return null;
  if (typeof alert !== 'object' || Array.isArray(alert)) throw new KmlAreaError(400, 'Os dados do alerta são inválidos.');
  const allowedKeys = ['level', 'category', 'event', 'location', 'startTime', 'startValue', 'endTime', 'endDateTime', 'message'];
  const normalized = {};
  for (const key of allowedKeys) {
    if (alert[key] === undefined || alert[key] === null) continue;
    const maxLength = key === 'message' ? 8_000 : 500;
    if (typeof alert[key] !== 'string' || alert[key].length > maxLength) throw new KmlAreaError(400, `O campo ${key} do alerta é inválido.`);
    normalized[key] = alert[key];
  }
  const serialized = JSON.stringify(normalized);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_ALERT_BYTES) throw new KmlAreaError(400, 'Os dados do alerta são grandes demais.');
  return serialized;
}

function normalizeArea(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new KmlAreaError(400, 'O corpo da área é inválido.');
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 100) throw new KmlAreaError(400, 'O nome da área é obrigatório e deve ter até 100 caracteres.');
  const geometry = validateGeometry(input.geometry);
  return {
    name,
    geometry: JSON.stringify(geometry),
    alert: normalizeAlert(input.alert)
  };
}

function mapRow(row) {
  return {
    id: String(row.id),
    name: row.name,
    geometry: parseJson(row.geometry_json, 'geometria'),
    alert: row.alert_json ? parseJson(row.alert_json, 'alerta') : null
  };
}

function normalizeId(id) {
  if (!/^\d{1,20}$/.test(id) || /^0+$/.test(id)) throw new KmlAreaError(400, 'O identificador da área é inválido.');
  return id;
}

export async function listKmlAreas() {
  await ensureSchema();
  const rows = await getDatabasePool().query(
    `SELECT id, name, geometry_json, alert_json FROM ${TABLE_NAME} ORDER BY id ASC`
  );
  return rows.map(mapRow);
}

export async function createKmlArea(input) {
  const area = normalizeArea(input);
  await ensureSchema();
  const result = await getDatabasePool().query(
    `INSERT INTO ${TABLE_NAME} (name, geometry_json, alert_json) VALUES (?, ?, ?)`,
    [area.name, area.geometry, area.alert]
  );
  return { id: String(result.insertId), name: area.name, geometry: JSON.parse(area.geometry), alert: area.alert ? JSON.parse(area.alert) : null };
}

export async function updateKmlArea(id, input) {
  const areaId = normalizeId(id);
  const area = normalizeArea(input);
  await ensureSchema();
  const pool = getDatabasePool();
  const existing = await pool.query(`SELECT id FROM ${TABLE_NAME} WHERE id = ? LIMIT 1`, [areaId]);
  if (!existing.length) throw new KmlAreaError(404, 'A área não foi encontrada.');
  await pool.query(
    `UPDATE ${TABLE_NAME} SET name = ?, geometry_json = ?, alert_json = ? WHERE id = ?`,
    [area.name, area.geometry, area.alert, areaId]
  );
  return { id: areaId, name: area.name, geometry: JSON.parse(area.geometry), alert: area.alert ? JSON.parse(area.alert) : null };
}

export async function deleteKmlArea(id) {
  const areaId = normalizeId(id);
  await ensureSchema();
  const result = await getDatabasePool().query(`DELETE FROM ${TABLE_NAME} WHERE id = ?`, [areaId]);
  if (!result.affectedRows) throw new KmlAreaError(404, 'A área não foi encontrada.');
}
