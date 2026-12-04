    const status = document.querySelector('#status');
    const ingestStatus = document.querySelector('#ingest-status');

    const map = L.map('map', { zoomControl: false, attributionControl: false, scrollWheelZoom: true }).setView([-30.08, -51.19], 7);
    L.control.attribution({ position: 'bottomleft' }).addTo(map);
    window.addEventListener('radar-map-zoom', event => {
      if (event.detail?.delta > 0) map.zoomIn();
      else if (event.detail?.delta < 0) map.zoomOut();
    });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    map.createPane('radarPane');
    map.getPane('radarPane').style.zIndex = 450;
    map.getPane('radarPane').style.pointerEvents = 'none';
    map.createPane('rsBoundaryPane');
    map.getPane('rsBoundaryPane').style.zIndex = 470;
    map.getPane('rsBoundaryPane').style.pointerEvents = 'none';
    const rsBoundaryLayer = L.geoJSON(null, {
      pane: 'rsBoundaryPane',
      style: { color: '#ffffff', weight: 2, opacity: 0.5, fill: false, fillOpacity: 0 },
      interactive: false
    }).addTo(map);
    const rsBoundaryQuery = new URLSearchParams({ formato: 'application/vnd.geo+json', qualidade: 'maxima' });
    fetch(`https://servicodados.ibge.gov.br/api/v3/malhas/estados/43?${rsBoundaryQuery}`)
      .then(response => {
        if (!response.ok) throw new Error(`IBGE respondeu HTTP ${response.status}`);
        return response.json();
      })
      .then(geojson => rsBoundaryLayer.addData(geojson))
      .catch(error => console.warn('Não foi possível carregar o limite estadual do RS:', error));
    const radarStates = new Map();
    function publishRadarStates() {
      const cards = [...radarStates.values()].map(state => ({
        key: state.key,
        label: state.label,
        fields: state.fields,
        selectedField: state.selectedField,
        selectedElevation: state.selectedElevation,
        elevations: state.sweeps.map((sweep, index) => {
          const data = Object.values(sweep.fields)[0];
          const angle = Number.isFinite(sweep.angle) ? `${sweep.angle.toFixed(1)}°` : `Corte ${index + 1}`;
          return { value: String(index), label: `${angle} — ${data.bins} bins` };
        }),
        opacity: state.opacity,
        visible: state.visible,
        info: state.info
      }));
      window.dispatchEvent(new CustomEvent('radar-states-changed', { detail: cards }));
    }
    window.addEventListener('react-radar-control', event => {
      const { key, control, value } = event.detail || {};
      const state = radarStates.get(key);
      if (!state) return;
      if (control === 'field') {
        if (key === 'chapeco') { void selectChapecoField(state, value); return; }
        state.selectedField = value;
        void renderRadarOverlay(state);
      } else if (control === 'elevation') {
        state.selectedElevation = Number(value);
        void renderRadarOverlay(state);
      } else if (control === 'opacity') {
        state.opacity = Number(value) / 100;
        state.overlay?.setOpacity(state.opacity);
      } else if (control === 'visibility') {
        setRadarVisibility(state, Boolean(value));
        if (state.visible) fitVisibleRadarBounds();
      }
      publishRadarStates();
    });
    const sourceConfigs = {
      chapeco: { label: 'Chapecó', checkbox: document.querySelector('#show-chapeco'), select: document.querySelector('#file-chapeco'), loopButton: document.querySelector('#loop-chapeco'), color: '#d52c26', looping: false, loopGeneration: 0, loopTimer: null, loopFiles: [], loopIndex: 0 },
      poa: { label: 'Porto Alegre (POA)', checkbox: document.querySelector('#show-poa'), select: document.querySelector('#file-poa'), loopButton: document.querySelector('#loop-poa'), color: '#2878d0', looping: false, loopGeneration: 0, loopTimer: null, loopFiles: [], loopIndex: 0 }
    };
    let remoteFilesById = new Map();
    let refreshBusy = false;
    const palette = [
      [-10, [38, 55, 70]], [0, [38, 75, 145]], [10, [24, 105, 210]],
      [20, [19, 184, 209]], [30, [25, 166, 74]], [40, [229, 216, 32]],
      [50, [237, 132, 32]], [60, [213, 44, 38]], [70, [229, 70, 193]]
    ];
    const rainbowProducts = {
      dbz: { field: 'dBZ', palette: 0 }, dbuz: { field: 'dBuZ', palette: 0 },
      kdp: { field: 'KDP', palette: 5 }, phidp: { field: 'PhiDP', palette: 2 },
      uphidp: { field: 'uPhiDP', palette: 2 }, rhohv: { field: 'RhoHV', palette: 3 },
      v: { field: 'V', palette: 1 }, w: { field: 'W', palette: 4 }, zdr: { field: 'ZDR', palette: 6 }
    };

    function radarCoordinates(latitude, longitude) {
      if (latitude === null || latitude === undefined || latitude === '' || longitude === null || longitude === undefined || longitude === '') return null;
      const lat = Number(latitude);
      const lon = Number(longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
      return { latitude: lat, longitude: lon };
    }

    function h5Attribute(object, name, fallback = null) {
      const value = object?.attrs?.[name]?.value;
      return value === undefined || value === null ? fallback : value;
    }

    function numeric(value) {
      return typeof value === 'bigint' ? Number(value) : Number(value);
    }

    function sortedDatasetNames(names, prefix) {
      return names.filter(name => new RegExp(`^${prefix}\\d+$`).test(name)).sort((a, b) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)));
    }

    function findBytes(bytes, text) {
      const needle = new TextEncoder().encode(text);
      outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
        for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
        return i;
      }
      return -1;
    }

    function attr(node, name) { return node?.getAttribute(name); }

    function headerNumber(slice, pargroup, name, fallback) {
      const value = slice.querySelector(name)?.textContent || pargroup.querySelector(name)?.textContent;
      return value ? Number(value) : fallback;
    }

    async function readRainbowBlob(bytes, blobId) {
      const start = findBytes(bytes, `<BLOB blobid="${blobId}"`);
      if (start < 0) throw new Error(`Bloco binário ${blobId} não encontrado.`);
      let end = start;
      while (end < bytes.length && bytes[end] !== 62) end++;
      if (end === bytes.length) throw new Error(`Cabeçalho do bloco ${blobId} incompleto.`);
      const header = new TextDecoder('ascii').decode(bytes.subarray(start, end + 1));
      const size = Number(header.match(/\bsize="(\d+)"/)?.[1]);
      const compression = header.match(/\bcompression="([^"]+)"/)?.[1];
      if (!Number.isFinite(size)) throw new Error(`Tamanho inválido no bloco ${blobId}.`);
      let dataStart = end + 1;
      if (bytes[dataStart] === 10) dataStart++;
      else if (bytes[dataStart] === 13 && bytes[dataStart + 1] === 10) dataStart += 2;
      const packed = bytes.subarray(dataStart, dataStart + size);
      if (packed.length !== size) throw new Error(`Bloco ${blobId} está truncado.`);
      if (compression !== 'qt') return packed;
      if (packed.length < 4) throw new Error(`Bloco comprimido ${blobId} é inválido.`);
      const expected = new DataView(packed.buffer, packed.byteOffset, 4).getUint32(0, false);
      if (!('DecompressionStream' in window)) throw new Error('Este navegador não oferece descompressão deflate. Tente uma versão recente do Chrome ou Edge.');
      const stream = new Blob([packed.subarray(4)]).stream().pipeThrough(new DecompressionStream('deflate'));
      const unpacked = new Uint8Array(await new Response(stream).arrayBuffer());
      if (unpacked.length !== expected) throw new Error(`Tamanho descomprimido incorreto no bloco ${blobId}.`);
      return unpacked;
    }

    async function parseRainbowVolume(file) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const closeAt = findBytes(bytes, '</volume>');
      if (closeAt < 0) throw new Error('Não encontrei o cabeçalho Rainbow 5 neste arquivo.');
      const xml = new TextDecoder('utf-8').decode(bytes.subarray(0, closeAt + '</volume>'.length));
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (doc.querySelector('parsererror')) throw new Error('O cabeçalho XML do volume não pôde ser lido.');
      const volume = doc.documentElement;
      const scan = volume.querySelector('scan');
      const pargroup = scan?.querySelector('pargroup');
      const slices = [...(scan?.children || [])].filter(node => node.tagName === 'slice');
      if (!slices.length) throw new Error('Este volume não contém cortes de elevação.');

      const parsed = [];
      for (let index = 0; index < slices.length; index++) {
        const slice = slices[index];
        const data = slice.querySelector('slicedata');
        const raw = data?.querySelector('rawdata');
        if (!raw) continue;
        const product = rainbowProducts[String(attr(raw, 'type') || '').toLowerCase()];
        if (!product) continue;
        const rays = Number(attr(raw, 'rays'));
        const bins = Number(attr(raw, 'bins'));
        const depth = Number(attr(raw, 'depth'));
        if (!rays || !bins) throw new Error(`Dimensões inválidas no corte ${index + 1}.`);
        if (![8, 16].includes(depth)) throw new Error(`O corte ${index + 1} usa ${depth} bits; este visualizador aceita 8 ou 16 bits.`);
        const encodedValues = await readRainbowBlob(bytes, attr(raw, 'blobid'));
        const expectedValues = rays * bins;
        if (encodedValues.length < expectedValues * depth / 8) throw new Error(`Dados incompletos no corte ${index + 1}.`);
        let values = encodedValues;
        if (depth === 16) {
          const view = new DataView(encodedValues.buffer, encodedValues.byteOffset, encodedValues.byteLength);
          values = new Uint16Array(expectedValues);
          for (let valueIndex = 0; valueIndex < expectedValues; valueIndex++) values[valueIndex] = view.getUint16(valueIndex * 2, false);
        }
        const rayInfo = [...data.querySelectorAll('rayinfo')];
        const startNode = rayInfo.find(node => attr(node, 'refid') === 'startangle');
        const stopNode = rayInfo.find(node => attr(node, 'refid') === 'stopangle');
        if (!startNode || !stopNode) throw new Error(`Ângulos do corte ${index + 1} não encontrados.`);
        const starts = await readRainbowBlob(bytes, attr(startNode, 'blobid'));
        const stops = await readRainbowBlob(bytes, attr(stopNode, 'blobid'));
        const startView = new DataView(starts.buffer, starts.byteOffset, starts.byteLength);
        const stopView = new DataView(stops.buffer, stops.byteOffset, stops.byteLength);
        const angles = new Float32Array(rays);
        for (let ray = 0; ray < rays; ray++) {
          let a = startView.getUint16(ray * 2, false) * 360 / 65536;
          let b = stopView.getUint16(ray * 2, false) * 360 / 65536;
          if (b < a && a - b > 180) b += 360;
          angles[ray] = ((a + b) / 2) % 360;
        }
        const min = Number(attr(raw, 'min'));
        const max = Number(attr(raw, 'max'));
        const scale = (max - min) / (2 ** depth - 2);
        parsed.push({
          index,
          angle: Number(attr(slice, 'posangle') || slice.querySelector('posangle')?.textContent),
          fields: { [product.field]: {
            rays, bins, values: values.subarray(0, rays * bins), angles,
            scale, offset: min - scale,
            nodata: Number(attr(raw, 'nodata') ?? 0), undetect: Number(attr(raw, 'undetect') ?? 0),
            palette: product.palette,
            stepKm: headerNumber(slice, pargroup, 'rangestep', 0.25),
            startKm: headerNumber(slice, pargroup, 'start_range', 0)
          } }
        });
      }
      if (!parsed.length) throw new Error('Não encontrei um produto Rainbow suportado neste volume.');
      const fields = [...new Set(parsed.flatMap(sweep => Object.keys(sweep.fields)))];
      const sensor = volume.querySelector('sensorinfo');
      const latitude = sensor?.querySelector('lat')?.textContent?.trim() ?? sensor?.getAttribute('lat');
      const longitude = sensor?.querySelector('lon')?.textContent?.trim() ?? sensor?.getAttribute('lon');
      return {
        parsed, fields, location: radarCoordinates(latitude, longitude),
        info: [sensor?.getAttribute('name') || 'Chapecó', scan.getAttribute('datetimehighaccuracy') || scan.getAttribute('date')].filter(Boolean).join(' · ')
      };
    }

    async function parseOdimH5(file) {
      let library;
      try {
        const h5wasmModuleUrl = '/node_modules/h5wasm/dist/esm/hdf5_hl.js';
        library = await import(/* @vite-ignore */ h5wasmModuleUrl);
      } catch {
        throw new Error('Para ler HDF5, inicie o servidor local com "node server.mjs" e abra http://localhost:3000.');
      }
      const h5wasm = library.default || library;
      await h5wasm.ready;
      const { FS } = await h5wasm.ready;
      const virtualPath = `/radar-${Date.now()}.h5`;
      FS.writeFile(virtualPath, new Uint8Array(await file.arrayBuffer()));
      let h5;
      try {
        h5 = new h5wasm.File(virtualPath, 'r');
        const rootWhat = h5.get('/what');
        const rootWhere = h5.get('/where');
        const rootHow = h5.get('/how');
        if (h5Attribute(rootWhat, 'object') !== 'PVOL') throw new Error('Este HDF5 não é um volume polar ODIM (object=PVOL).');
        const datasetNames = sortedDatasetNames(h5.get('/').keys(), 'dataset');
        if (!datasetNames.length) throw new Error('Não encontrei cortes de varredura no arquivo HDF5.');
        const parsed = [];
        for (let i = 0; i < datasetNames.length; i++) {
          const base = `/${datasetNames[i]}`;
          const where = h5.get(`${base}/where`);
          const how = h5.get(`${base}/how`);
          const rays = numeric(h5Attribute(where, 'nrays', 0));
          const bins = numeric(h5Attribute(where, 'nbins', 0));
          const starts = h5Attribute(how, 'startazA');
          const stops = h5Attribute(how, 'stopazA');
          if (!rays || !bins || !starts || !stops) continue;
          const angles = new Float32Array(rays);
          for (let ray = 0; ray < rays; ray++) {
            let a = Number(starts[ray]);
            let b = Number(stops[ray]);
            if (b < a && a - b > 180) b += 360;
            angles[ray] = ((a + b) / 2) % 360;
          }
          const fields = {};
          const dataNames = sortedDatasetNames(h5.get(base).keys(), 'data');
          for (const dataName of dataNames) {
            const dataPath = `${base}/${dataName}`;
            const what = h5.get(`${dataPath}/what`);
            const quantity = String(h5Attribute(what, 'quantity', ''));
            if (!['TH', 'DBZH'].includes(quantity)) continue;
            const dataset = h5.get(`${dataPath}/data`);
            if (dataset.shape[0] !== rays || dataset.shape[1] !== bins) continue;
            const metadata = dataset.value;
            const raw = h5Attribute(what, 'nodata', 0);
            const undetect = h5Attribute(what, 'undetect', 1);
            fields[quantity] = {
              rays, bins, values: metadata,
              angles,
              scale: numeric(h5Attribute(what, 'gain', 1)),
              offset: numeric(h5Attribute(what, 'offset', 0)),
              nodata: numeric(raw), undetect: numeric(undetect),
              stepKm: numeric(h5Attribute(where, 'rscale', 250)) / 1000,
              startKm: numeric(h5Attribute(where, 'rstart', 0))
            };
          }
          if (Object.keys(fields).length) parsed.push({
            index: i,
            angle: numeric(h5Attribute(where, 'elangle', NaN)),
            fields
          });
        }
        if (!parsed.length) throw new Error('Não encontrei campos de refletividade TH ou DBZH.');
        const availableFields = [...new Set(parsed.flatMap(sweep => Object.keys(sweep.fields)))];
        const source = String(h5Attribute(rootWhat, 'source', 'Radar'));
        const date = String(h5Attribute(rootWhat, 'date', ''));
        const time = String(h5Attribute(rootWhat, 'time', ''));
        const latitude = h5Attribute(rootWhere, 'lat');
        const longitude = h5Attribute(rootWhere, 'lon');
        const location = radarCoordinates(latitude, longitude);
        const elevationAngles = parsed.map(sweep => Number.isFinite(sweep.angle) ? sweep.angle.toFixed(1) : '?').join(', ');
        return {
          parsed,
          fields: availableFields,
          location,
          info: `${source} · ${date} ${time} · ${parsed.length} elevações (${elevationAngles}°) · ${latitude}, ${longitude}`
        };
      } finally {
        h5?.close();
        try { FS.unlink(virtualPath); } catch {}
      }
    }

    function colorFor(dbz) {
      if (dbz <= 0) return [38, 75, 145];
      for (let i = 1; i < palette.length; i++) {
        const [hi, hc] = palette[i];
        if (dbz <= hi) {
          const [lo, lc] = palette[i - 1];
          const t = Math.max(0, Math.min(1, (dbz - lo) / (hi - lo)));
          return lc.map((v, k) => Math.round(v + (hc[k] - v) * t));
        }
      }
      return palette[palette.length - 1][1];
    }

    const RADAR_EARTH_RADIUS_M = 6371008.8;

    function buildRayLookup(sweep) {
      const lookup = new Uint16Array(1440);
      for (let slot = 0; slot < lookup.length; slot++) {
        const bearing = slot / 4;
        let bestRay = 0;
        let smallestDelta = 360;
        for (let ray = 0; ray < sweep.rays; ray++) {
          const delta = Math.abs(((bearing - sweep.angles[ray] + 540) % 360) - 180);
          if (delta < smallestDelta) { smallestDelta = delta; bestRay = ray; }
        }
        lookup[slot] = bestRay;
      }
      return lookup;
    }

    function radarBounds(sweep, location) {
      const latitude = location.latitude * Math.PI / 180;
      const maxRangeKm = sweep.startKm + sweep.bins * sweep.stepKm;
      const maxRangeM = maxRangeKm * 1000;
      const angularRadius = maxRangeM / RADAR_EARTH_RADIUS_M;
      const latDelta = angularRadius * 180 / Math.PI;
      const lonDelta = Math.asin(Math.sin(angularRadius) / Math.cos(latitude)) * 180 / Math.PI;
      const south = Math.max(-85, location.latitude - latDelta);
      const north = Math.min(85, location.latitude + latDelta);
      const west = location.longitude - lonDelta;
      const east = location.longitude + lonDelta;
      return L.latLngBounds([[south, west], [north, east]]);
    }

    const radarVertexShader = `#version 300 es
      in vec2 a_position;
      void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
    `;
    const radarFragmentShader = `#version 300 es
      precision highp float;
      precision highp int;
      uniform sampler2D u_values;
      uniform highp usampler2D u_rays;
      uniform vec2 u_map_min;
      uniform vec2 u_view_size;
      uniform float u_world_size;
      uniform float u_dpr;
      uniform vec2 u_radar;
      uniform float u_radar_lat_rad;
      uniform float u_bins;
      uniform float u_ray_count;
      uniform float u_start_km;
      uniform float u_step_km;
      uniform float u_gain;
      uniform float u_offset;
      uniform float u_nodata;
      uniform float u_undetect;
      uniform float u_opacity;
      uniform int u_palette;
      out vec4 outColor;
      const float PI = 3.141592653589793;
      const float EARTH = 6371008.8;
      vec3 colorFor(float d) {
        vec3 blue=vec3(38.,75.,145.)/255.;
        vec3 cyan=vec3(24.,180.,210.)/255.;
        vec3 green=vec3(25.,166.,74.)/255.;
        vec3 yellow=vec3(229.,216.,32.)/255.;
        vec3 red=vec3(213.,44.,38.)/255.;
        vec3 neutral=vec3(235.,238.,225.)/255.;
        if (u_palette==1 || u_palette==5 || u_palette==6) {
          float low=u_palette==1 ? -32. : (u_palette==5 ? -2. : -8.);
          float high=u_palette==1 ? 32. : (u_palette==5 ? 2. : 12.);
          if (d < 0.) return mix(blue,neutral,clamp((d-low)/(-low),0.,1.));
          return mix(neutral,red,clamp(d/high,0.,1.));
        }
        if (u_palette==2) {
          float phase=mod(mod(d,360.)+360.,360.)/60.;
          int sector=int(floor(phase));
          float t=fract(phase);
          if (sector==0) return mix(blue,cyan,t);
          if (sector==1) return mix(cyan,green,t);
          if (sector==2) return mix(green,yellow,t);
          if (sector==3) return mix(yellow,red,t);
          if (sector==4) return mix(red,vec3(220.,65.,190.)/255.,t);
          return mix(vec3(220.,65.,190.)/255.,blue,t);
        }
        if (u_palette==3) {
          if (d<0.25) return mix(vec3(38.,25.,100.)/255.,blue,clamp(d/0.25,0.,1.));
          if (d<0.5) return mix(blue,cyan,(d-0.25)/0.25);
          if (d<0.75) return mix(cyan,green,(d-0.5)/0.25);
          return mix(green,yellow,clamp((d-0.75)/0.25,0.,1.));
        }
        if (u_palette==4) {
          float x=clamp(d/16.,0.,1.);
          if (x<0.33) return mix(blue,cyan,x/0.33);
          if (x<0.66) return mix(cyan,yellow,(x-0.33)/0.33);
          return mix(yellow,red,(x-0.66)/0.34);
        }
        if (d <= 0.0) return blue;
        if (d <= 10.) return mix(blue, vec3(24.,105.,210.)/255., d/10.);
        if (d <= 20.) return mix(vec3(24.,105.,210.)/255., cyan, (d-10.)/10.);
        if (d <= 30.) return mix(cyan, green, (d-20.)/10.);
        if (d <= 40.) return mix(green, yellow, (d-30.)/10.);
        if (d <= 50.) return mix(yellow, vec3(237.,132.,32.)/255., (d-40.)/10.);
        if (d <= 60.) return mix(vec3(237.,132.,32.)/255., red, (d-50.)/10.);
        if (d <= 70.) return mix(red, vec3(229.,70.,193.)/255., (d-60.)/10.);
        return vec3(229.,70.,193.)/255.;
      }
      void main() {
        vec2 local = vec2(gl_FragCoord.x / u_dpr, u_view_size.y - gl_FragCoord.y / u_dpr);
        float mx = u_map_min.x + local.x;
        float my = u_map_min.y + local.y;
        float merc = PI * (1.0 - 2.0 * my / u_world_size);
        float lat = atan(0.5 * (exp(merc) - exp(-merc))) * 180.0 / PI;
        float lon = mx / u_world_size * 360.0 - 180.0;
        float east = (lon-u_radar.x) * PI/180.0 * EARTH * cos(u_radar_lat_rad);
        float north = (lat-u_radar.y) * PI/180.0 * EARTH;
        float bin = floor((length(vec2(east,north))/1000.0-u_start_km)/u_step_km);
        if (bin < 0.0 || bin >= u_bins) { outColor=vec4(0.); return; }
        float bearing = degrees(atan(east,north));
        if (bearing < 0.0) bearing += 360.0;
        int slot = int(floor(bearing*4.0+0.5)) % 1440;
        uint ray = texelFetch(u_rays, ivec2(slot,0), 0).r;
        if (float(ray) >= u_ray_count) { outColor=vec4(0.); return; }
        float raw = texelFetch(u_values, ivec2(int(bin),int(ray)), 0).r;
        if (abs(raw-u_nodata)<0.25 || abs(raw-u_undetect)<0.25) { outColor=vec4(0.); return; }
        outColor=vec4(colorFor(raw*u_gain+u_offset),u_opacity);
      }
    `;

    function compileRadarShader(gl, type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const message = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`Falha ao compilar WebGL: ${message}`);
      }
      return shader;
    }

    const WebGLRadarLayer = L.Layer.extend({
      initialize(sweep, location, opacity) { this._sweep=sweep; this._location=location; this._opacity=opacity; },
      onAdd(mapInstance) {
        this._map=mapInstance;
        this._canvas=document.createElement('canvas');
        this._canvas.style.position='absolute';
        this._canvas.style.pointerEvents='none';
        mapInstance.getPane('radarPane').appendChild(this._canvas);
        this._gl=this._canvas.getContext('webgl2',{alpha:true,antialias:false,premultipliedAlpha:false});
        if (!this._gl) throw new Error('Este navegador não disponibiliza WebGL 2.');
        const gl=this._gl;
        const vertex=compileRadarShader(gl,gl.VERTEX_SHADER,radarVertexShader);
        const fragment=compileRadarShader(gl,gl.FRAGMENT_SHADER,radarFragmentShader);
        this._program=gl.createProgram(); gl.attachShader(this._program,vertex); gl.attachShader(this._program,fragment); gl.linkProgram(this._program);
        gl.deleteShader(vertex); gl.deleteShader(fragment);
        if (!gl.getProgramParameter(this._program,gl.LINK_STATUS)) throw new Error(`Falha ao iniciar WebGL: ${gl.getProgramInfoLog(this._program)}`);
        this._buffer=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,this._buffer);
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]),gl.STATIC_DRAW);
        this._position=gl.getAttribLocation(this._program,'a_position');
        this._valuesTexture=gl.createTexture(); this._raysTexture=gl.createTexture();
        mapInstance.on('move zoom resize viewreset',this._redraw,this);
        this._uploadData(); this._redraw();
      },
      onRemove(mapInstance) {
        mapInstance.off('move zoom resize viewreset',this._redraw,this);
        const gl=this._gl;
        if (gl) { gl.deleteTexture(this._valuesTexture); gl.deleteTexture(this._raysTexture); gl.deleteBuffer(this._buffer); gl.deleteProgram(this._program); }
        this._canvas?.remove(); this._gl=null; this._canvas=null;
      },
      setOpacity(value) { this._opacity=value; this._redraw(); },
      setData(sweep,location) { this._sweep=sweep; this._location=location; this._uploadData(); this._redraw(); },
      _uploadData() {
        if (!this._gl || !this._sweep) return;
        const gl=this._gl, sweep=this._sweep;
        const values=new Float32Array(sweep.rays*sweep.bins);
        for (let i=0;i<values.length;i++) values[i]=Number(sweep.values[i]);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this._valuesTexture);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,sweep.bins,sweep.rays,0,gl.RED,gl.FLOAT,values);
        const rays=buildRayLookup(sweep);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,this._raysTexture);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.R16UI,rays.length,1,0,gl.RED_INTEGER,gl.UNSIGNED_SHORT,rays);
      },
      _redraw() {
        if (!this._map || !this._gl || !this._sweep) return;
        const mapInstance=this._map, gl=this._gl, size=mapInstance.getSize(), dpr=Math.min(window.devicePixelRatio||1,2);
        this._canvas.style.width=`${size.x}px`; this._canvas.style.height=`${size.y}px`;
        L.DomUtil.setPosition(this._canvas,mapInstance.containerPointToLayerPoint([0,0]));
        this._canvas.width=Math.max(1,Math.round(size.x*dpr)); this._canvas.height=Math.max(1,Math.round(size.y*dpr));
        gl.viewport(0,0,this._canvas.width,this._canvas.height); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(this._program);
        gl.bindBuffer(gl.ARRAY_BUFFER,this._buffer); gl.enableVertexAttribArray(this._position); gl.vertexAttribPointer(this._position,2,gl.FLOAT,false,0,0);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this._valuesTexture);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,this._raysTexture);
        const bounds=mapInstance.getPixelBounds(), sweep=this._sweep, program=this._program;
        const f=(name,value)=>gl.uniform1f(gl.getUniformLocation(program,name),value);
        gl.uniform1i(gl.getUniformLocation(program,'u_values'),0); gl.uniform1i(gl.getUniformLocation(program,'u_rays'),1);
        gl.uniform2f(gl.getUniformLocation(program,'u_map_min'),bounds.min.x,bounds.min.y);
        gl.uniform2f(gl.getUniformLocation(program,'u_view_size'),size.x,size.y);
        gl.uniform2f(gl.getUniformLocation(program,'u_radar'),this._location.longitude,this._location.latitude);
        f('u_world_size',256*2**mapInstance.getZoom()); f('u_dpr',dpr); f('u_radar_lat_rad',this._location.latitude*Math.PI/180);
        f('u_bins',sweep.bins); f('u_ray_count',sweep.rays); f('u_start_km',sweep.startKm); f('u_step_km',sweep.stepKm);
        f('u_gain',sweep.scale); f('u_offset',sweep.offset); f('u_nodata',sweep.nodata); f('u_undetect',sweep.undetect); f('u_opacity',this._opacity);
        gl.uniform1i(gl.getUniformLocation(program,'u_palette'),sweep.palette||0);
        gl.drawArrays(gl.TRIANGLES,0,6);
      }
    });

    function removeRadarOverlay(state) {
      state.overlayGeneration++;
      if (state.overlay) map.removeLayer(state.overlay);
      if (state.centerMarker) map.removeLayer(state.centerMarker);
      state.overlay = null;
      state.centerMarker = null;
      state.bounds = null;
    }

    function setRadarVisibility(state, visible) {
      state.visible = visible;
      if (state.overlay) {
        if (visible) state.overlay.addTo(map);
        else map.removeLayer(state.overlay);
      }
      if (state.centerMarker) {
        if (visible) state.centerMarker.addTo(map);
        else map.removeLayer(state.centerMarker);
      }
      updateVisibleRadarStatus();
      publishRadarStates();
    }

    function updateVisibleRadarStatus() {
      const labels = [...radarStates.values()].filter(state => state.visible).map(state => state.label);
      status.textContent = labels.length ? `Radares visíveis: ${labels.join(' + ')}` : 'Nenhum radar selecionado no mapa.';
    }

    function fitVisibleRadarBounds() {
      const locations = [...radarStates.values()]
        .filter(state => state.visible && state.location)
        .map(state => L.latLng(state.location.latitude, state.location.longitude));
      if (!locations.length) return false;
      const focusBounds = locations.length === 1
        ? L.circle(locations[0], { radius: 180_000 }).getBounds()
        : L.latLngBounds(locations);
      const compactLayout = window.matchMedia('(max-width: 640px)').matches;
      map.fitBounds(focusBounds, {
        paddingTopLeft: compactLayout ? [24, 24] : [390, 48],
        paddingBottomRight: compactLayout ? [24, 24] : [56, 48],
        maxZoom: 7
      });
      return true;
    }

    async function renderRadarOverlay(state) {
      const selected = state.sweeps[state.selectedElevation];
      const sweep = selected?.fields?.[state.selectedField];
      const location = state.location;
      state.overlayGeneration++;
      if (!sweep || !location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
        removeRadarOverlay(state);
        return;
      }
      try {
        const overlay = state.overlay || new WebGLRadarLayer(sweep, location, state.opacity);
        if (state.overlay) overlay.setData(sweep, location);
        state.overlay = overlay;
        state.bounds = radarBounds(sweep, location);
        if (state.centerMarker) map.removeLayer(state.centerMarker);
        state.centerMarker = L.circleMarker([location.latitude, location.longitude], {
          radius: 4, color: '#ffffff', weight: 1, fillColor: state.color, fillOpacity: 1, interactive: false
        });
        if (state.visible) {
          if (!map.hasLayer(overlay)) overlay.addTo(map);
          state.centerMarker.addTo(map);
        }
      } catch (error) {
        status.textContent = 'Falha WebGL (' + state.label + '): ' + error.message;
      }
    }

    async function loadVolume(file, { key, label, visible, color, fileKey = file.name }, shouldCommit = () => true, historyDate = null) {
      status.textContent = `Lendo volume de ${label} e descompactando os dados…`;
      try {
        const volume = /\.vol$/i.test(file.name) ? await parseRainbowVolume(file) : await parseOdimH5(file);
        if (!shouldCommit()) return;
        const previous = radarStates.get(key);
        const selectedField = previous && volume.fields.includes(previous.selectedField)
          ? previous.selectedField : volume.fields.includes('TH') ? 'TH' : volume.fields[0];
        const selectedElevation = previous && previous.selectedElevation < volume.parsed.length ? previous.selectedElevation : 0;
        const state = {
          key, label, color, visible, fileKey, volumeName: file.name, historyDate,
          info: `${volume.info || file.name} · ${volume.parsed.length} cortes`,
          sweeps: volume.parsed, fields: volume.fields, location: volume.location,
          selectedField, selectedElevation, overlay: previous?.overlay || null,
          centerMarker: previous?.centerMarker || null,
          overlayGeneration: previous?.overlayGeneration || 0, bounds: previous?.bounds || null,
          opacity: previous?.opacity ?? 0.78
        };
        radarStates.set(key, state);
        if (previous) previous.overlayGeneration++;
        if (!state.location) state.info += ' · coordenadas ausentes';
        publishRadarStates();
        await renderRadarOverlay(state);
        if (!previous && state.visible) fitVisibleRadarBounds();
        updateVisibleRadarStatus();
      } catch (error) {
        status.textContent = `Não foi possível abrir ${label}: ${error.message}`;
      }
    }

    function remoteId(file) { return `${file.source}|${file.name}`; }

    const chapecoProductSuffix = {
      dBZ: 'dbz', dBuZ: 'dbuz', KDP: 'kdp', PhiDP: 'phidp', uPhiDP: 'uphidp',
      RhoHV: 'rhohv', V: 'v', W: 'w', ZDR: 'zdr'
    };
    function chapecoScanTime(name) {
      const digits = name.match(/^(\d{14})/)?.[1];
      if (!digits) return NaN;
      return Date.UTC(Number(digits.slice(0, 4)), Number(digits.slice(4, 6)) - 1, Number(digits.slice(6, 8)), Number(digits.slice(8, 10)), Number(digits.slice(10, 12)), Number(digits.slice(12, 14)));
    }
    function chapecoProductFromName(name) {
      return name.match(/([a-z]+)\.vol$/i)?.[1].toLowerCase() || '';
    }
    async function selectChapecoField(state, field) {
      const suffix = chapecoProductSuffix[field];
      if (!suffix) return;
      let candidates;
      try {
        if (state.historyDate) {
          const query = new URLSearchParams({ source: 'chapeco', date: state.historyDate });
          const response = await fetch(`/api/radars/history?${query}`, { cache: 'no-store' });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || `Falha HTTP ${response.status}`);
          candidates = result.files || [];
        } else {
          candidates = [...remoteFilesById.values()].filter(file => file.source === 'chapeco');
        }
      } catch (error) {
        status.textContent = `Não foi possível listar os campos de Chapecó: ${error.message}`;
        return;
      }
      candidates = candidates.filter(file => chapecoProductFromName(file.name) === suffix);
      if (!candidates.length) {
        status.textContent = `O campo ${field} não está disponível nos volumes carregados.`;
        return;
      }
      const currentTime = chapecoScanTime(state.volumeName || '');
      candidates.sort((a, b) => Math.abs(chapecoScanTime(a.name) - currentTime) - Math.abs(chapecoScanTime(b.name) - currentTime));
      const target = { ...candidates[0], source: 'chapeco' };
      const isExactScan = chapecoScanTime(target.name) === currentTime;
      const config = sourceConfigs.chapeco;
      if (!state.historyDate) {
        config.select.value = remoteId(target);
        window.dispatchEvent(new CustomEvent('radar-source-options', { detail: {
          source: 'chapeco', selected: config.select.value,
          items: [...config.select.options].map(option => ({ value: option.value, label: option.textContent }))
        } }));
      }
      if (!isExactScan) status.textContent = `Esse horário não tem ${field}; carregando o volume mais próximo disponível.`;
      const generation = (state.fieldLoadGeneration || 0) + 1;
      state.fieldLoadGeneration = generation;
      const isCurrent = () => radarStates.get('chapeco') === state && state.fieldLoadGeneration === generation;
      try { await loadRemoteFile(target, isCurrent, state.historyDate); }
      catch (error) { status.textContent = `Não foi possível abrir ${field} de Chapecó: ${error.message}`; }
    }

    async function loadRemoteFile(file, shouldCommit = () => true, historyDate = null) {
      const config = sourceConfigs[file.source];
      if (!config) return;
      if (!shouldCommit()) return;
      const key = `${remoteId(file)}|${file.modifiedAt}|${file.size}|${historyDate || ''}`;
      if (radarStates.get(file.source)?.fileKey === key) return;
      const query = historyDate ? `?date=${encodeURIComponent(historyDate)}` : '';
      const response = await fetch(`/api/radars/file/${encodeURIComponent(file.source)}/${encodeURIComponent(file.name)}${query}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Falha ao abrir ${file.name} (HTTP ${response.status}).`);
      const blob = await response.blob();
      if (!shouldCommit()) return;
      await loadVolume(new File([blob], file.name), {
        key: file.source, label: config.label, visible: config.checkbox.checked, color: config.color, fileKey: key
      }, shouldCommit, historyDate);
    }

    function stopRadarLoop(source) {
      const config = sourceConfigs[source];
      if (!config) return;
      config.looping = false;
      config.loopGeneration++;
      if (config.loopTimer) clearTimeout(config.loopTimer);
      config.loopTimer = null;
      const state = radarStates.get(source);
      if (state) state.overlayGeneration++;
      config.loopButton.textContent = '▶ Loop · 1 s';
      config.loopButton.setAttribute('aria-pressed', 'false');
      window.dispatchEvent(new CustomEvent('radar-loop-state', { detail: { source, looping: false } }));
    }

    async function showNextLoopFrame(source, generation) {
      const config = sourceConfigs[source];
      if (!config?.looping || generation !== config.loopGeneration) return;
      const file = config.loopFiles[config.loopIndex];
      if (!file) { stopRadarLoop(source); return; }
      config.select.value = remoteId(file);
      window.dispatchEvent(new CustomEvent('radar-source-options', { detail: {
        source, selected: config.select.value,
        items: [...config.select.options].map(option => ({ value: option.value, label: option.textContent }))
      } }));
      const isCurrent = () => config.looping && generation === config.loopGeneration;
      try { await loadRemoteFile(file, isCurrent); }
      catch (error) {
        if (isCurrent()) status.textContent = `Loop de ${config.label}: ${error.message}`;
      }
      if (!isCurrent()) return;
      config.loopIndex = (config.loopIndex + 1) % config.loopFiles.length;
      config.loopTimer = setTimeout(() => { void showNextLoopFrame(source, generation); }, 1000);
    }

    async function startRadarLoop(source) {
      const config = sourceConfigs[source];
      if (!config) return;
      const selectedFile = remoteFilesById.get(config.select.value);
      const selectedChapecoProduct = source === 'chapeco'
        ? (selectedFile?.name.match(/([a-z]+)\.vol$/i)?.[1].toLowerCase() || 'dbz')
        : null;
      const files = [...remoteFilesById.values()]
        .filter(file => file.source === source && (source !== 'chapeco' || file.name.match(/([a-z]+)\.vol$/i)?.[1].toLowerCase() === selectedChapecoProduct))
        .sort((a, b) => Date.parse(a.modifiedAt) - Date.parse(b.modifiedAt));
      if (files.length < 2) {
        status.textContent = files.length
          ? `O loop de ${config.label} precisa de pelo menos dois volumes salvos.`
          : `Nenhum volume salvo de ${config.label} para reproduzir.`;
        return;
      }
      config.looping = true;
      const generation = ++config.loopGeneration;
      config.loopFiles = files;
      const currentIndex = files.findIndex(file => remoteId(file) === config.select.value);
      config.loopIndex = currentIndex >= 0 ? currentIndex : 0;
      config.loopButton.textContent = 'Ⅱ Pausar';
      config.loopButton.setAttribute('aria-pressed', 'true');
      window.dispatchEvent(new CustomEvent('radar-loop-state', { detail: { source, looping: true } }));
      await showNextLoopFrame(source, generation);
    }

    async function refreshRemoteFiles() {
      if (refreshBusy) return;
      refreshBusy = true;
      try {
        const response = await fetch('/api/radars', { cache: 'no-store' });
        if (!response.ok) throw new Error(`API de radares indisponível (HTTP ${response.status}).`);
        const snapshot = await response.json();
        const files = snapshot.files || [];
        remoteFilesById = new Map(files.map(file => [remoteId(file), file]));
        for (const [source, config] of Object.entries(sourceConfigs)) {
          const previousValue = config.select.value || `auto:${source}`;
          const sourceFiles = files.filter(file => file.source === source);
          const options = [new Option(`${config.label} — mais recente (automático)`, `auto:${source}`), ...sourceFiles.map(file => {
            const time = new Date(file.modifiedAt).toLocaleString('pt-BR');
            return new Option(`${time} · ${file.name}`, remoteId(file));
          })];
          config.select.replaceChildren(...options);
          config.select.value = previousValue.startsWith('auto:') || !remoteFilesById.has(previousValue) ? `auto:${source}` : previousValue;
          window.dispatchEvent(new CustomEvent('radar-source-options', { detail: {
            source, selected: config.select.value,
            items: [...config.select.options].map(option => ({ value: option.value, label: option.textContent }))
          } }));
          const latestFile = source === 'chapeco'
            ? sourceFiles.find(file => /dbz\.vol$/i.test(file.name)) || sourceFiles[0]
            : sourceFiles[0];
          const selectedFile = config.select.value.startsWith('auto:') ? latestFile : remoteFilesById.get(config.select.value);
          if (config.checkbox.checked && selectedFile) {
            try { await loadRemoteFile(selectedFile); }
            catch (error) { status.textContent = `Não foi possível abrir ${config.label}: ${error.message}`; }
          }
        }
        const sourceStatus = Object.entries(snapshot.status || {}).map(([source, state]) => {
          const label = sourceConfigs[source]?.label || source;
          const detail = state.error ? `erro: ${state.error}` : state.lastSuccess ? `atualizado ${new Date(state.lastSuccess).toLocaleTimeString('pt-BR')}` : 'aguardando primeiro download';
          return `${label}: ${detail}`;
        }).join(' · ');
        ingestStatus.textContent = sourceStatus;
        if (![...radarStates.values()].some(state => state.visible)) updateVisibleRadarStatus();
      } catch (error) {
        ingestStatus.textContent = `Não foi possível buscar os radares: ${error.message}`;
      } finally { refreshBusy = false; }
    }

    for (const [source, config] of Object.entries(sourceConfigs)) {
      config.checkbox.addEventListener('change', () => {
        if (!config.checkbox.checked) stopRadarLoop(source);
        const state = radarStates.get(source);
        if (state) setRadarVisibility(state, config.checkbox.checked);
        if (config.checkbox.checked) {
          if (state?.bounds) fitVisibleRadarBounds();
          void refreshRemoteFiles();
        }
        else updateVisibleRadarStatus();
      });
      config.select.addEventListener('change', () => {
        stopRadarLoop(source);
        const currentState = radarStates.get(source);
        if (currentState) currentState.fieldLoadGeneration = (currentState.fieldLoadGeneration || 0) + 1;
        if (config.select.value.startsWith('auto:')) { void refreshRemoteFiles(); return; }
        const file = remoteFilesById.get(config.select.value);
        if (file) void loadRemoteFile(file).catch(error => { status.textContent = `Não foi possível abrir ${config.label}: ${error.message}`; });
      });
      config.loopButton.addEventListener('click', () => {
        if (config.looping) stopRadarLoop(source);
        else void startRadarLoop(source);
      });
    }

    window.addEventListener('radar-history-frame-selected', event => {
      const { source, file, date } = event.detail || {};
      if (!sourceConfigs[source] || !file || !date) return;
      void loadRemoteFile({ ...file, source }, () => true, date).catch(error => {
        status.textContent = `N\u00e3o foi poss\u00edvel abrir o hist\u00f3rico: ${error.message}`;
      });
    });

    void refreshRemoteFiles();
    setInterval(() => { void refreshRemoteFiles(); }, 30_000);
