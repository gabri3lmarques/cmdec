const nativeFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const response = await nativeFetch(...args);
      const requestUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      if (response.status === 401 && !requestUrl.includes('/api/auth/')) location.replace('/login');
      return response;
    };
    const fileInput = document.querySelector('#file');
    const status = document.querySelector('#status');
    const logoutButton = document.querySelector('#logout-button');
    const ingestStatus = document.querySelector('#ingest-status');
    const notificationToggle = document.querySelector('#notification-toggle');
    const kmlDocumentName = document.querySelector('#kml-document-name');
    const exportKmlButton = document.querySelector('#export-kml');
    const clearKmlButton = document.querySelector('#clear-kml');
    const kmlPersistenceStatus = document.querySelector('#kml-persistence-status');
    const alertLevelSelect = document.querySelector('#alert-level');
    const alertCategorySelect = document.querySelector('#alert-category');
    const alertEventSelect = document.querySelector('#alert-event');
    const alertLocationInput = document.querySelector('#alert-location');
    const alertStartTimeInput = document.querySelector('#alert-start-time');
    const alertEndTimeInput = document.querySelector('#alert-end-time');
    const alertMessage = document.querySelector('#alert-message');
    const alertGenerateButton = document.querySelector('#alert-generate');
    const alertSaveButton = document.querySelector('#alert-save');
    const alertCopyButton = document.querySelector('#alert-copy');
    const alertCopyStatus = document.querySelector('#alert-copy-status');
    let activeAlertLayer = null;
    let activeAlertDraft = null;
    let alertDialogIsOpen = false;

    const map = L.map('map', { zoomControl: false, attributionControl: false, scrollWheelZoom: true }).setView([-29.2, -52.2], 6);
    L.control.attribution({ position: 'bottomleft' }).addTo(map);
    window.addEventListener('radar-map-zoom', event => {
      if (event.detail?.delta > 0) map.zoomIn();
      else if (event.detail?.delta < 0) map.zoomOut();
    });
    map.on(L.Draw.Event.CREATED, event => {
      event.layer.setStyle(kmlDrawStyle);
      event.layer.kmlName = `Área ${editableAreas.getLayers().length + 1}`;
      editableAreas.addLayer(event.layer);
      attachKmlDeleteHandle(event.layer);
      renderKmlAreaList();
      void persistKmlArea(event.layer).catch(showKmlPersistenceError);
    });
    map.on(L.Draw.Event.EDITED, event => {
      event.layers.eachLayer(layer => scheduleKmlAreaSave(layer));
      editableAreas.eachLayer(layer => {
        layer.kmlDeleteMarker?.setLatLng(layer.getBounds().getCenter());
        syncKmlAlertMarker(layer);
      });
      renderKmlAreaList();
    });
    map.on(L.Draw.Event.DELETED, renderKmlAreaList);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    map.createPane('radarPane');
    map.getPane('radarPane').style.zIndex = 450;
    map.getPane('radarPane').style.pointerEvents = 'none';
    map.createPane('stateBoundaryPane');
    map.getPane('stateBoundaryPane').style.zIndex = 440;
    map.createPane('drawingPane');
    map.getPane('drawingPane').style.zIndex = 520;
    const editableAreas = L.featureGroup().addTo(map);
    const rsBorderOpacity = document.getElementById('rs-border-opacity');
    const rsBorderOpacityLabel = document.getElementById('rs-border-opacity-label');
    let rsBoundaryLayer = null;
    rsBorderOpacity.addEventListener('input', () => {
      const opacity = Number(rsBorderOpacity.value) / 100;
      rsBorderOpacityLabel.textContent = `Opacidade da borda · ${rsBorderOpacity.value}%`;
      rsBoundaryLayer?.setStyle({ opacity });
    });
    fetch('https://cdn.jsdelivr.net/gh/henriquemalvar/br-geojson@main/dist/estados.geojson')
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then(geojson => {
        const state = {
          type: 'FeatureCollection',
          features: geojson.features.filter(feature => feature.properties?.sigla === 'RS')
        };
        if (!state.features.length) throw new Error('Limite do RS não encontrado');
        rsBoundaryLayer = L.geoJSON(state, {
          pane: 'stateBoundaryPane',
          attribution: 'Limite estadual: IBGE, via br-geojson',
          style: () => ({ color: '#007aff', weight: 3, opacity: Number(rsBorderOpacity.value) / 100, fillOpacity: 0 })
        }).addTo(map);
      })
      .catch(error => console.warn('Não foi possível carregar o limite do Rio Grande do Sul:', error));
    const kmlDrawStyle = { pane: 'drawingPane', color: '#f28c00', weight: 2, opacity: 1, fillColor: '#d49696', fillOpacity: 0 };
    const kmlEditStyle = { ...kmlDrawStyle, color: '#007aff', fillColor: '#007aff' };
    function getKmlAreaStyle(layer) {
      const alertColors = { amarelo: '#ffd400', laranja: '#f28c00', vermelho: '#ea4343' };
      const color = alertColors[layer.kmlAlert?.level];
      return color ? { ...kmlDrawStyle, color } : kmlDrawStyle;
    }
    const polygonPreviewStyle = { ...kmlDrawStyle, color: '#007aff', fillColor: '#007aff' };
    const polygonVertexIcon = L.divIcon({
      className: 'leaflet-div-icon leaflet-editing-icon radar-polygon-vertex',
      iconSize: [10, 10],
      iconAnchor: [5, 5]
    });
    L.drawLocal.draw.toolbar.buttons.polygon = 'Desenhar polígono';
    L.drawLocal.edit.toolbar.buttons.edit = 'Editar áreas';
    L.drawLocal.edit.toolbar.buttons.remove = 'Remover áreas';
    L.drawLocal.draw.handlers.polygon.tooltip.start = 'Clique para iniciar o polígono.';
    L.drawLocal.draw.handlers.polygon.tooltip.cont = 'Clique para continuar.';
    L.drawLocal.draw.handlers.polygon.tooltip.end = 'Clique no primeiro ponto para fechar.';
    let polygonCreateButton = null;
    const polygonDrawOptions = {
      allowIntersection: false, showArea: true, metric: true,
      shapeOptions: polygonPreviewStyle, icon: polygonVertexIcon
    };
    const polygonDrawHandler = new L.Draw.Polygon(map, polygonDrawOptions);
    const syncPolygonCreateButton = () => {
      polygonCreateButton?.setAttribute('aria-pressed', String(polygonDrawHandler.enabled()));
    };
    polygonDrawHandler.on('enabled disabled', syncPolygonCreateButton);
    const polygonCreateControl = L.control({ position: 'topright' });
    polygonCreateControl.onAdd = () => {
      const button = L.DomUtil.create('button', 'polygon-create-control');
      button.type = 'button';
      button.setAttribute('aria-label', 'Criar novo polígono');
      button.setAttribute('data-tooltip', 'Criar polígono');
      button.setAttribute('aria-pressed', 'false');
      button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      polygonCreateButton = button;
      L.DomEvent.disableClickPropagation(button);
      L.DomEvent.disableScrollPropagation(button);
      L.DomEvent.on(button, 'click', event => {
        L.DomEvent.stop(event);
        if (polygonDrawHandler.enabled()) polygonDrawHandler.disable();
        else polygonDrawHandler.enable();
        syncPolygonCreateButton();
      });
      syncPolygonCreateButton();
      return button;
    };
    polygonCreateControl.addTo(map);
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
    const NOTIFICATION_STORAGE_KEY = 'cmdec.radar.notifications.v1';
    const RADAR_SEEN_STORAGE_KEY = 'cmdec.radar.latest-seen.v1';
    const NOTIFICATION_INITIALIZED_KEY = 'cmdec.radar.notifications-initialized.v1';

    function readLocalJson(key, fallback) {
      try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
      catch { return fallback; }
    }

    let radarNotifications = readLocalJson(NOTIFICATION_STORAGE_KEY, []);
    radarNotifications = Array.isArray(radarNotifications)
      ? radarNotifications.filter(item => item && typeof item.id === 'string' && ['chapeco', 'poa'].includes(item.source)).slice(0, 5)
      : [];
    let lastSeenRadarUpdates = readLocalJson(RADAR_SEEN_STORAGE_KEY, {});
    if (!lastSeenRadarUpdates || typeof lastSeenRadarUpdates !== 'object' || Array.isArray(lastSeenRadarUpdates)) lastSeenRadarUpdates = {};
    let notificationsInitialized = readLocalJson(NOTIFICATION_INITIALIZED_KEY, false) === true;

    function saveRadarNotifications() {
      try {
        localStorage.setItem(NOTIFICATION_STORAGE_KEY, JSON.stringify(radarNotifications));
        localStorage.setItem(RADAR_SEEN_STORAGE_KEY, JSON.stringify(lastSeenRadarUpdates));
        localStorage.setItem(NOTIFICATION_INITIALIZED_KEY, JSON.stringify(notificationsInitialized));
      } catch { /* A centralização segue funcionando durante a sessão sem armazenamento local. */ }
    }

    function formatRadarNotificationTime(value) {
      const date = new Date(value);
      if (!Number.isFinite(date.getTime())) return 'Horário indisponível';
      const time = date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const day = date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
      return `Última atualização · ${time} · ${day}`;
    }

    function showRadarUpdateToast(sources) {
      const labels = [...sources].map(source => source === 'poa' ? 'POA' : 'Chapecó');
      const message = labels.length > 1 ? `Radares ${labels.join(' e ')} atualizados` : `Radar ${labels[0]} atualizado`;
      window.dispatchEvent(new CustomEvent('radar-update-toast', { detail: { message } }));
    }

    function renderNotificationCenter() {
      window.dispatchEvent(new CustomEvent('radar-notifications-changed', {
        detail: {
          items: radarNotifications.map(item => ({
            ...item,
            time: formatRadarNotificationTime(item.modifiedAt).replace('Última atualização · ', '')
          }))
        }
      }));
    }

    function radarFileUpdateId(file) {
      return `${file.source}|${file.name}|${file.modifiedAt || ''}|${file.size ?? ''}`;
    }

    function updateRadarNotifications(files) {
      const recentFiles = files.filter(file => ['chapeco', 'poa'].includes(file.source))
        .sort((a, b) => (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0));
      if (!recentFiles.length) return;

      if (!notificationsInitialized) {
        const initialItems = recentFiles.slice(0, 5).map(file => ({
          id: radarFileUpdateId(file), source: file.source,
          modifiedAt: file.modifiedAt || new Date().toISOString(), read: true
        }));
        const initialIds = new Set(initialItems.map(item => item.id));
        radarNotifications = [...initialItems, ...radarNotifications.filter(item => !initialIds.has(item.id))].slice(0, 5);
        for (const source of Object.keys(sourceConfigs)) {
          const latest = recentFiles.find(file => file.source === source);
          if (latest) lastSeenRadarUpdates[source] = radarFileUpdateId(latest);
        }
        notificationsInitialized = true;
        saveRadarNotifications();
        renderNotificationCenter();
        return;
      }

      let changed = false;
      const updatedSources = new Set();
      for (const source of Object.keys(sourceConfigs)) {
        const sourceFiles = recentFiles.filter(file => file.source === source);
        const latest = sourceFiles[0];
        if (!latest) continue;
        const latestId = radarFileUpdateId(latest);
        const seenId = lastSeenRadarUpdates[source];
        if (seenId === latestId) continue;
        const seenIndex = sourceFiles.findIndex(file => radarFileUpdateId(file) === seenId);
        const newFiles = seenIndex > 0 ? sourceFiles.slice(0, seenIndex).reverse() : [latest];
        for (const file of newFiles) {
          const id = radarFileUpdateId(file);
          if (radarNotifications.some(item => item.id === id)) continue;
          radarNotifications.unshift({
            id, source, modifiedAt: file.modifiedAt || new Date().toISOString(), read: false
          });
          updatedSources.add(source);
          changed = true;
        }
        lastSeenRadarUpdates[source] = latestId;
      }
      radarNotifications.sort((a, b) => (Date.parse(b.modifiedAt) || 0) - (Date.parse(a.modifiedAt) || 0));
      radarNotifications = radarNotifications.slice(0, 5);
      saveRadarNotifications();
      if (changed) {
        renderNotificationCenter();
        showRadarUpdateToast(updatedSources);
      }
    }

    notificationToggle.addEventListener('click', () => {
      radarNotifications = radarNotifications.map(item => ({ ...item, read: true }));
      saveRadarNotifications();
      renderNotificationCenter();
    });
    window.addEventListener('radar-notifications-opened', () => {
      radarNotifications = radarNotifications.map(item => ({ ...item, read: true }));
      saveRadarNotifications();
      renderNotificationCenter();
    });
    window.addEventListener('radar-notification-delete', event => {
      radarNotifications = radarNotifications.filter(item => item.id !== event.detail?.id);
      saveRadarNotifications();
      renderNotificationCenter();
    });
    renderNotificationCenter();

    const palette = [
      [-10, [38, 55, 70]], [0, [38, 75, 145]], [10, [24, 105, 210]],
      [20, [19, 184, 209]], [30, [25, 166, 74]], [40, [229, 216, 32]],
      [50, [237, 132, 32]], [60, [213, 44, 38]], [70, [229, 70, 193]]
    ];

    function findBytes(bytes, text, from = 0) {
      const needle = new TextEncoder().encode(text);
      outer: for (let i = from; i <= bytes.length - needle.length; i++) {
        for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
        return i;
      }
      return -1;
    }

    function attr(element, name, fallback = null) {
      const value = element?.getAttribute(name);
      return value === null || value === '' ? fallback : value;
    }

    function radarCoordinates(latitude, longitude) {
      if (latitude === null || latitude === undefined || latitude === '' || longitude === null || longitude === undefined || longitude === '') return null;
      const lat = Number(latitude);
      const lon = Number(longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
      return { latitude: lat, longitude: lon };
    }

    function headerNumber(slice, pargroup, name, fallback) {
      const value = slice.querySelector(name)?.textContent || pargroup.querySelector(name)?.textContent;
      return value ? Number(value) : fallback;
    }

    async function readBlob(bytes, blobId) {
      const marker = `<BLOB blobid="${blobId}"`;
      const start = findBytes(bytes, marker);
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
      const sliceNodes = [...(scan?.children || [])].filter(node => node.tagName === 'slice');
      if (!sliceNodes.length) throw new Error('Este volume não contém cortes de elevação.');

      const parsed = [];
      for (let i = 0; i < sliceNodes.length; i++) {
        const slice = sliceNodes[i];
        const data = slice.querySelector('slicedata');
        const raw = data?.querySelector('rawdata');
        if (!raw || attr(raw, 'type') !== 'dBZ') continue;
        const rays = Number(attr(raw, 'rays'));
        const bins = Number(attr(raw, 'bins'));
        const depth = Number(attr(raw, 'depth'));
        if (depth !== 8) throw new Error(`O corte ${i + 1} usa ${depth} bits; este visualizador básico espera 8 bits.`);
        const dataBytes = await readBlob(bytes, attr(raw, 'blobid'));
        if (dataBytes.length < rays * bins) throw new Error(`Dados incompletos no corte ${i + 1}.`);
        const angleNodes = [...data.querySelectorAll('rayinfo')];
        const startNode = angleNodes.find(node => attr(node, 'refid') === 'startangle');
        const stopNode = angleNodes.find(node => attr(node, 'refid') === 'stopangle');
        if (!startNode || !stopNode) throw new Error(`Ângulos do corte ${i + 1} não encontrados.`);
        const startBytes = await readBlob(bytes, attr(startNode, 'blobid'));
        const stopBytes = await readBlob(bytes, attr(stopNode, 'blobid'));
        const starts = new DataView(startBytes.buffer, startBytes.byteOffset, startBytes.byteLength);
        const stops = new DataView(stopBytes.buffer, stopBytes.byteOffset, stopBytes.byteLength);
        const angles = new Float32Array(rays);
        for (let ray = 0; ray < rays; ray++) {
          let a = starts.getUint16(ray * 2, false) * 360 / 65536;
          let b = stops.getUint16(ray * 2, false) * 360 / 65536;
          if (b < a && a - b > 180) b += 360;
          angles[ray] = ((a + b) / 2) % 360;
        }
        parsed.push({
          index: i,
          angle: Number(attr(slice, 'posangle', slice.querySelector('posangle')?.textContent)),
          fields: {
            dBZ: {
              rays, bins, values: dataBytes.subarray(0, rays * bins), angles,
              scale: (Number(attr(raw, 'max')) - Number(attr(raw, 'min'))) / (2 ** depth - 2),
              offset: Number(attr(raw, 'min')) - (Number(attr(raw, 'max')) - Number(attr(raw, 'min'))) / (2 ** depth - 2),
              nodata: 0, undetect: 0,
              stepKm: headerNumber(slice, pargroup, 'rangestep', 0.25),
              startKm: headerNumber(slice, pargroup, 'start_range', 0)
            }
          }
        });
      }
      if (!parsed.length) throw new Error('Não encontrei dados dBZ neste volume.');
      const sensor = volume.querySelector('sensorinfo');
      const latitude = sensor?.querySelector('lat')?.textContent?.trim() ?? sensor?.getAttribute('lat');
      const longitude = sensor?.querySelector('lon')?.textContent?.trim() ?? sensor?.getAttribute('lon');
      return {
        parsed,
        fields: ['dBZ'],
        location: radarCoordinates(latitude, longitude),
        info: [sensor?.getAttribute('name') || 'Radar', scan.getAttribute('datetimehighaccuracy') || scan.getAttribute('date')].filter(Boolean).join(' · ')
      };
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
    const RADAR_RASTER_SIZE = 800;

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

    async function createGeoreferencedRaster(sweep, location, state, generation) {
      const size = RADAR_RASTER_SIZE;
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
      const northMercator = Math.log(Math.tan(Math.PI / 4 + north * Math.PI / 360));
      const southMercator = Math.log(Math.tan(Math.PI / 4 + south * Math.PI / 360));
      const imageCanvas = document.createElement('canvas');
      imageCanvas.width = size;
      imageCanvas.height = size;
      const imageContext = imageCanvas.getContext('2d', { willReadFrequently: false });
      const image = imageContext.createImageData(size, size);
      const pixels = image.data;
      const radiansPerDegree = Math.PI / 180;
      const eastByColumn = new Float32Array(size);
      const northByRow = new Float32Array(size);
      const cosRadarLatitude = Math.cos(latitude);
      for (let x = 0; x < size; x++) {
        const lon = west + (x + 0.5) / size * (east - west);
        eastByColumn[x] = (lon - location.longitude) * radiansPerDegree * RADAR_EARTH_RADIUS_M * cosRadarLatitude;
      }
      for (let y = 0; y < size; y++) {
        const mercatorY = northMercator + (y + 0.5) / size * (southMercator - northMercator);
        const rowLatitude = (2 * Math.atan(Math.exp(mercatorY)) - Math.PI / 2) * 180 / Math.PI;
        northByRow[y] = (rowLatitude - location.latitude) * radiansPerDegree * RADAR_EARTH_RADIUS_M;
      }

      const rayLookup = buildRayLookup(sweep);
      for (let y = 0; y < size; y++) {
        const northing = northByRow[y];
        for (let x = 0; x < size; x++) {
          const easting = eastByColumn[x];
          const distance = Math.hypot(easting, northing);
          if (distance > maxRangeM) continue;
          const bin = Math.floor((distance / 1000 - sweep.startKm) / sweep.stepKm);
          if (bin < 0 || bin >= sweep.bins) continue;
          let bearing = Math.atan2(easting, northing) * 180 / Math.PI;
          if (bearing < 0) bearing += 360;
          const ray = rayLookup[Math.round(bearing * 4) % rayLookup.length];
          const raw = sweep.values[ray * sweep.bins + bin];
          if (raw === sweep.nodata || raw === sweep.undetect) continue;
          const [red, green, blue] = colorFor(raw * sweep.scale + sweep.offset);
          const pixel = (y * size + x) * 4;
          pixels[pixel] = red;
          pixels[pixel + 1] = green;
          pixels[pixel + 2] = blue;
          pixels[pixel + 3] = 255;
        }
        if (y % 64 === 63) {
          if (generation !== state.overlayGeneration) return null;
          await new Promise(requestAnimationFrame);
        }
      }
      imageContext.putImageData(image, 0, 0);
      const blob = await new Promise(resolve => imageCanvas.toBlob(resolve, 'image/png'));
      if (!blob || generation !== state.overlayGeneration) return null;
      return {
        blob,
        bounds: L.latLngBounds([[south, west], [north, east]]),
        maxRangeKm
      };
    }

    function removeRadarOverlay(state) {
      state.overlayGeneration++;
      if (state.overlay) map.removeLayer(state.overlay);
      if (state.overlayUrl) URL.revokeObjectURL(state.overlayUrl);
      if (state.centerMarker) map.removeLayer(state.centerMarker);
      state.overlay = null;
      state.overlayUrl = null;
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

    function createKmlContextIcon(layer) {
      const hasAlert = Boolean(layer.kmlAlert);
      const alertActions = hasAlert
        ? '<button class="kml-context-button alert-edit" type="button" data-kml-action="edit-alert" aria-label="Editar alerta"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14 5 5 5M4 20l4.5-1 10.8-10.8a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button class="kml-context-button alert-view" type="button" data-kml-action="view-alert" aria-label="Ver alerta"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.7"/></svg></button>'
        : '<button class="kml-context-button alert" type="button" data-kml-action="create-alert" aria-label="Criar alerta para esta \u00e1rea"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 3v5m-2.5-2.5h5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button>';
      const width = hasAlert ? 184 : 140;
      return L.divIcon({
        className: 'kml-delete-marker', iconSize: [width, 44], iconAnchor: [width / 2, 22],
        html: '<div class="kml-context-actions" role="group" aria-label="A\u00e7\u00f5es da \u00e1rea">' +
          '<button class="kml-context-button delete" type="button" data-kml-action="delete" aria-label="Excluir \u00e1rea"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 4v5m4-5v5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' +
          '<button class="kml-context-button edit" type="button" data-kml-action="edit" aria-label="Editar pol\u00edgono" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m14 5 5 5M4 20l4.5-1 10.8-10.8a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' + alertActions + '</div>'
      });
    }

    function syncKmlAlertMarker(layer) {
      if (!layer.kmlAlert) {
        if (layer.kmlAlertMarker && map.hasLayer(layer.kmlAlertMarker)) map.removeLayer(layer.kmlAlertMarker);
        layer.kmlAlertMarker = null;
        return;
      }
      const level = layer.kmlAlert.level || 'laranja';
      const icon = L.divIcon({
        className: 'kml-alert-marker-icon level-' + level,
        iconSize: [42, 42], iconAnchor: [21, 21],
        html: '<span class="kml-alert-siren" role="img" aria-label="Esta \u00e1rea possui um alerta">&#128680;</span>'
      });
      let center = layer.getBounds().getCenter();
      if (layer._map && typeof layer.getCenter === 'function') {
        try { center = layer.getCenter(); } catch { /* Use the bounds center until Leaflet can calculate its centroid. */ }
      }
      if (layer.kmlAlertMarker) {
        layer.kmlAlertMarker.setLatLng(center);
        layer.kmlAlertMarker.setIcon(icon);
      } else {
        layer.kmlAlertMarker = L.marker(center, { icon, pane: 'markerPane', interactive: false, keyboard: false, zIndexOffset: 1300 }).addTo(map);
      }
    }

    function attachKmlDeleteHandle(layer) {
      let hideTimer = null;
      const deleteMarker = L.marker(layer.getBounds().getCenter(), { icon: createKmlContextIcon(layer), keyboard: true, zIndexOffset: 1500 });
      const syncActionLabels = () => {
        const actionLabels = layer.kmlAlert
          ? { delete: 'Excluir \u00e1rea', edit: 'Editar pol\u00edgono', 'edit-alert': 'Editar alerta', 'view-alert': 'Ver alerta' }
          : { delete: 'Excluir \u00e1rea', edit: 'Editar pol\u00edgono', 'create-alert': 'Criar alerta' };
        for (const [action, label] of Object.entries(actionLabels)) {
          const button = deleteMarker.getElement()?.querySelector('[data-kml-action="' + action + '"]');
          button?.removeAttribute('title');
          button?.setAttribute('data-tooltip', label);
        }
      };
      deleteMarker.on('add', syncActionLabels);
      layer.kmlRefreshContextActions = () => {
        deleteMarker.setIcon(createKmlContextIcon(layer));
        syncActionLabels();
      };
      layer.kmlDeleteMarker = deleteMarker;
      const show = () => {
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = null;
        deleteMarker.setLatLng(layer.getBounds().getCenter());
        if (!map.hasLayer(deleteMarker)) deleteMarker.addTo(map);
        syncActionLabels();
        deleteMarker.getElement()?.querySelector('[data-kml-action="edit"]')?.setAttribute('aria-pressed', String(Boolean(layer.kmlEditing)));
      };
      const scheduleHide = () => {
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          if (map.hasLayer(deleteMarker)) map.removeLayer(deleteMarker);
          hideTimer = null;
        }, 650);
      };
      deleteMarker.on('mouseover', () => { if (hideTimer) clearTimeout(hideTimer); hideTimer = null; });
      deleteMarker.on('mouseout', scheduleHide);
      deleteMarker.on('click', event => {
        const target = event.originalEvent?.target?.closest('[data-kml-action]');
        if (!target) return;
        L.DomEvent.stop(event.originalEvent);
        if (target.dataset.kmlAction === 'delete') {
          void deleteKmlArea(layer).then(renderKmlAreaList).catch(showKmlPersistenceError);
        } else if (target.dataset.kmlAction === 'edit') toggleKmlPolygonEditing(layer);
        else if (target.dataset.kmlAction === 'create-alert') openKmlAlertDialog(layer, 'create');
        else if (target.dataset.kmlAction === 'edit-alert') openKmlAlertDialog(layer, 'edit');
        else if (target.dataset.kmlAction === 'view-alert') openKmlAlertDialog(layer, 'view');
      });
      layer.on('mouseover', show);
      layer.on('mouseout', scheduleHide);
      layer.on('click', show);
      layer.on('edit', () => {
        deleteMarker.setLatLng(layer.getBounds().getCenter());
        syncKmlAlertMarker(layer);
        renderKmlAreaList();
        scheduleKmlAreaSave(layer);
      });
      layer.on('remove', () => {
        if (hideTimer) clearTimeout(hideTimer);
        layer.editing?.disable();
        layer.kmlEditing = false;
        if (map.hasLayer(deleteMarker)) map.removeLayer(deleteMarker);
        if (layer.kmlAlertMarker && map.hasLayer(layer.kmlAlertMarker)) map.removeLayer(layer.kmlAlertMarker);
      });
      syncKmlAlertMarker(layer);
    }

    function toggleKmlPolygonEditing(layer) {
      if (!layer.editing || typeof layer.editing.enable !== 'function') {
        status.textContent = 'Não foi possível iniciar a edição deste polígono.';
        return;
      }
      if (layer.kmlEditing) {
        layer.editing.disable();
        layer.kmlEditing = false;
        layer.setStyle(getKmlAreaStyle(layer));
      } else {
        editableAreas.eachLayer(other => {
          if (other !== layer && other.kmlEditing) {
            other.editing?.disable();
            other.kmlEditing = false;
            other.setStyle(getKmlAreaStyle(other));
            other.kmlDeleteMarker?.getElement()?.querySelector('[data-kml-action="edit"]')?.setAttribute('aria-pressed', 'false');
          }
        });
        layer.setStyle(kmlEditStyle);
        layer.editing.enable();
        layer.kmlEditing = true;
      }
      layer.kmlDeleteMarker?.getElement()?.querySelector('[data-kml-action="edit"]')?.setAttribute('aria-pressed', String(layer.kmlEditing));
    }

    const KML_ALERT_LEVELS = [
      { value: 'amarelo', label: 'Amarelo', condition: 'ATENÇÃO', risk: 'MODERADO', severity: 'Moderada', action: 'Observar', color: '#ffd400' },
      { value: 'laranja', label: 'Laranja', condition: 'ALERTA', risk: 'ALTO', severity: 'Alta', action: 'Preparar', color: '#f28c00' },
      { value: 'vermelho', label: 'Vermelho', condition: 'ALERTA', risk: 'MUITO ALTO', severity: 'Muito alta', action: 'Agir', color: '#ea4343' }
    ];
    const KML_ALERT_CATEGORIES = [
      'Tempestade Local/Convectiva - Granizo', 'Tempestade Local/Convectiva - Vendaval',
      'Vendaval', 'Chuvas Intensas'
    ];
    const KML_ALERT_EVENTS = [
      'tempestade c/ granizo e vento', 'tempestade c/ vento e granizo', 'chuva, granizo e vento',
      'chuva intensa', 'chuva volumosa', 'tempestade c/ granizo grande', 'chuva intensa e volumosa',
      'rajada de vento de xx-xx km/h', 'rajada acima de xx km/h', 'chuva e vento',
      'chuva, vento e granizo', 'granizo, vento e chuva', 'chuva persistente'
    ];
    KML_ALERT_LEVELS.forEach(level => alertLevelSelect.add(new Option(level.label, level.value)));
    KML_ALERT_CATEGORIES.forEach(category => alertCategorySelect.add(new Option(category, category)));
    KML_ALERT_EVENTS.forEach(eventName => alertEventSelect.add(new Option(eventName, eventName)));

    function localDateTimeValue(date) {
      const pad = value => String(value).padStart(2, '0');
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function formatAlertTime(value, fallback) {
      if (!value) return fallback;
      const [hours, minutes] = value.split(':');
      return `${hours}h${minutes}`;
    }

    function openKmlAlertDialog(layer, mode = 'create') {
      activeAlertLayer = layer;
      activeAlertDraft = null;
      const settings = layer.kmlAlert || {};
      const editing = mode === 'edit';
      const viewOnly = mode === 'view';
      alertSaveButton.disabled = true;
      alertGenerateButton.textContent = editing ? 'Salvar alterações' : 'Gerar e salvar alerta';
      alertLevelSelect.value = settings.level || 'laranja';
      alertCategorySelect.value = settings.category || (alertLevelSelect.value === 'amarelo'
        ? 'Tempestade Local/Convectiva - Granizo' : 'Tempestade Local/Convectiva - Vendaval');
      alertEventSelect.value = settings.event || (alertLevelSelect.value === 'amarelo'
        ? 'chuva, granizo e vento' : 'tempestade c/ vento e granizo');
      alertLocationInput.value = settings.location || layer.kmlName || '';
      const now = new Date();
      alertStartTimeInput.value = settings.startValue || `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      alertEndTimeInput.value = settings.endDateTime || '';
      alertMessage.value = settings.message || '';
      alertCopyButton.disabled = !settings.message;
      alertCopyStatus.textContent = viewOnly ? 'Visualização somente leitura.' : settings.message ? 'Alerta salvo. Edite os campos e salve novamente para atualizar.' : '';
      alertDialogIsOpen = true;
      window.dispatchEvent(new CustomEvent('radar-alert-dialog-open', {
        detail: { editing, viewOnly, area: layer.kmlName || 'Área desenhada' }
      }));
    }

    function invalidateAlertPreview() {
      if (!alertDialogIsOpen || !activeAlertLayer) return;
      activeAlertDraft = null;
      alertMessage.value = '';
      window.dispatchEvent(new CustomEvent('radar-alert-message-changed', { detail: { message: '' } }));
      window.dispatchEvent(new CustomEvent('radar-alert-preview-invalidated'));
      alertSaveButton.disabled = true;
      alertCopyButton.disabled = true;
      alertCopyStatus.textContent = 'Os campos mudaram. Gere novamente para salvar a versão atualizada.';
    }

    [alertLevelSelect, alertCategorySelect, alertEventSelect, alertLocationInput, alertStartTimeInput, alertEndTimeInput]
      .forEach(input => input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', invalidateAlertPreview));

    function buildKmlAlertMessage(layer) {
      const level = KML_ALERT_LEVELS.find(item => item.value === alertLevelSelect.value) || KML_ALERT_LEVELS[1];
      const eventName = alertEventSelect.value.trim();
      const eventSentence = eventName ? eventName.charAt(0).toUpperCase() + eventName.slice(1) : 'Tempestade';
      const category = alertCategorySelect.value;
      const location = alertLocationInput.value.trim() || layer.kmlName || 'área informada';
      const startTime = formatAlertTime(alertStartTimeInput.value, '[hora inicial]');
      const endTime = formatAlertTime(alertEndTimeInput.value.slice(11, 16), '[hora final]');
      const delivery = level.value === 'amarelo' ? 'Redes Sociais' : 'SMS';
      const placeIntro = level.value === 'amarelo'
        ? `${eventSentence}, devem atuar em áreas de ${location}. Sugerimos o envio do seguinte alerta:`
        : `${eventSentence}, atuam nas proximidades de ${location}. Sugerimos o envio do seguinte alerta:`;
      const riskText = level.value === 'amarelo' ? 'alagamentos e destelhamento' : 'destelhamento';
      const closing = level.value === 'amarelo' ? 'Fique atento.' : 'Mantenha-se seguro.';
      return [
        'Prezados,', '', placeIntro, '', `*Tipo de Envio*: ${delivery}`, '',
        `*Categoria do Evento*: ${category}`, `*Hora Inicial*: ${startTime}`, `*Hora Final*: ${endTime}`,
        `*Severidade*: ${level.severity}`, '*Urgência*: Esperado', '*Confiança*: Observado',
        `*Ação Necessária*: ${level.action}`, '', '',
        `RS: Alerta ${level.label.toUpperCase()}. Condição de ${level.condition} para ${eventName}. Risco ${level.risk} de ${riskText}. Validade até ${endTime}. ${closing}`
      ].join('\n');
    }

    function showAlertSaveSuccess(updated) {
      window.dispatchEvent(new CustomEvent('radar-alert-save-success', { detail: { updated } }));
    }

    function generateKmlAlert() {
      if (!activeAlertLayer) return;
      const layer = activeAlertLayer;
      const level = KML_ALERT_LEVELS.find(item => item.value === alertLevelSelect.value) || KML_ALERT_LEVELS[1];
      const endDateTime = alertEndTimeInput.value;
      activeAlertDraft = {
        level: level.value,
        category: alertCategorySelect.value,
        event: alertEventSelect.value,
        location: alertLocationInput.value.trim() || layer.kmlName || '',
        startTime: formatAlertTime(alertStartTimeInput.value, ''),
        startValue: alertStartTimeInput.value,
        endTime: formatAlertTime(endDateTime.slice(11, 16), ''),
        endDateTime,
        message: buildKmlAlertMessage(layer)
      };
      alertMessage.value = activeAlertDraft.message;
      window.dispatchEvent(new CustomEvent('radar-alert-message-changed', { detail: { message: alertMessage.value } }));
      window.dispatchEvent(new CustomEvent('radar-alert-preview-generated'));
      alertCopyButton.disabled = false;
      alertSaveButton.disabled = false;
      alertCopyStatus.textContent = 'Texto gerado. Revise a mensagem antes de salvar o alerta.';
    }

    async function saveKmlAlert() {
      if (!activeAlertLayer || !activeAlertDraft) return;
      const layer = activeAlertLayer;
      const updatingExistingAlert = Boolean(layer.kmlAlert);
      layer.kmlAlert = { ...activeAlertDraft };
      const level = KML_ALERT_LEVELS.find(item => item.value === layer.kmlAlert.level) || KML_ALERT_LEVELS[1];
      layer.setStyle({ color: level.color });
      alertSaveButton.disabled = true;
      alertCopyStatus.textContent = 'Salvando o alerta…';
      try {
        await persistKmlArea(layer);
        syncKmlAlertMarker(layer);
        layer.kmlRefreshContextActions?.();
        renderKmlAreaList();
        alertCopyStatus.textContent = 'Alerta salvo.';
        showAlertSaveSuccess(updatingExistingAlert);
      } catch (error) {
        showKmlPersistenceError(error);
        alertCopyStatus.textContent = `O alerta não foi salvo: ${error.message}`;
        alertSaveButton.disabled = false;
      }
    }

    async function copyAlertMessage() {
      if (!alertMessage.value) return;
      try {
        await navigator.clipboard.writeText(alertMessage.value);
        alertCopyStatus.textContent = 'Mensagem copiada.';
      } catch {
        alertMessage.focus();
        alertMessage.select();
        let copied = false;
        try { copied = document.execCommand('copy'); } catch {}
        alertCopyStatus.textContent = copied ? 'Mensagem copiada.' : 'Selecione o texto e copie manualmente.';
      }
    }

    function renderKmlAreaList() {
      const layers = editableAreas.getLayers();
      exportKmlButton.disabled = layers.length === 0;
      clearKmlButton.disabled = layers.length === 0;
      window.dispatchEvent(new CustomEvent('radar-kml-areas-changed', {
        detail: layers.map((layer, index) => ({
          id: layer._leaflet_id,
          layer,
          name: layer.kmlName || `Área ${index + 1}`,
          level: layer.kmlAlert?.level || ''
        }))
      }));
    }

    window.addEventListener('radar-kml-rename', event => {
      const { layer, name } = event.detail || {};
      if (!layer) return;
      layer.kmlName = String(name || '').trim() || 'Área desenhada';
      scheduleKmlAreaSave(layer);
    });
    window.addEventListener('radar-kml-rename-commit', event => {
      const layer = event.detail?.layer;
      if (layer) void persistKmlArea(layer).catch(showKmlPersistenceError);
    });

    const kmlAreaSaveQueue = new WeakMap();
    const kmlAreaSaveTimers = new WeakMap();

    function showKmlPersistenceError(error) {
      kmlPersistenceStatus.textContent = `Falha na persistência: ${error.message}`;
      kmlPersistenceStatus.dataset.state = 'error';
      console.error('Falha na persistência das áreas KML:', error);
    }

    function persistKmlArea(layer) {
      const pendingTimer = kmlAreaSaveTimers.get(layer);
      if (pendingTimer) clearTimeout(pendingTimer);
      kmlAreaSaveTimers.delete(layer);
      const previous = kmlAreaSaveQueue.get(layer);
      const operation = (previous ? previous.catch(() => {}) : Promise.resolve()).then(async () => {
        const isUpdate = Boolean(layer.kmlAreaId);
        const url = isUpdate ? `/api/areas/${encodeURIComponent(layer.kmlAreaId)}` : '/api/areas';
        const response = await fetch(url, {
          method: isUpdate ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: layer.kmlName || 'Área sem nome',
            geometry: layer.toGeoJSON().geometry,
            alert: layer.kmlAlert || null
          })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.area?.id) throw new Error(result.error || `Falha HTTP ${response.status}.`);
        layer.kmlAreaId = String(result.area.id);
        kmlPersistenceStatus.textContent = 'Área salva no banco de dados.';
        kmlPersistenceStatus.dataset.state = 'success';
        return result.area;
      });
      kmlAreaSaveQueue.set(layer, operation);
      return operation;
    }

    function scheduleKmlAreaSave(layer) {
      const pendingTimer = kmlAreaSaveTimers.get(layer);
      if (pendingTimer) clearTimeout(pendingTimer);
      kmlAreaSaveTimers.set(layer, setTimeout(() => {
        kmlAreaSaveTimers.delete(layer);
        void persistKmlArea(layer).catch(showKmlPersistenceError);
      }, 450));
    }

    async function deleteKmlArea(layer) {
      const pendingTimer = kmlAreaSaveTimers.get(layer);
      if (pendingTimer) clearTimeout(pendingTimer);
      kmlAreaSaveTimers.delete(layer);
      const pendingSave = kmlAreaSaveQueue.get(layer);
      if (pendingSave) {
        try { await pendingSave; }
        catch (error) { if (layer.kmlAreaId) throw error; }
      }
      if (layer.kmlAreaId) {
        const response = await fetch(`/api/areas/${encodeURIComponent(layer.kmlAreaId)}`, { method: 'DELETE' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Falha HTTP ${response.status}.`);
      }
      editableAreas.removeLayer(layer);
      kmlPersistenceStatus.textContent = 'Área excluída do banco de dados.';
      kmlPersistenceStatus.dataset.state = 'success';
    }

    async function loadSavedKmlAreas() {
      try {
        const response = await fetch('/api/areas', { cache: 'no-store' });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || `Falha HTTP ${response.status}.`);
        for (const record of result.areas || []) {
          const layer = L.geoJSON(record.geometry, { pane: 'drawingPane', style: kmlDrawStyle }).getLayers()[0];
          if (!layer) continue;
          layer.kmlAreaId = String(record.id);
          layer.kmlName = record.name;
          layer.kmlAlert = record.alert || null;
          layer.setStyle(getKmlAreaStyle(layer));
          editableAreas.addLayer(layer);
          attachKmlDeleteHandle(layer);
        }
        renderKmlAreaList();
        kmlPersistenceStatus.textContent = `${(result.areas || []).length} ${result.areas?.length === 1 ? 'área carregada' : 'áreas carregadas'} do banco de dados.`;
        kmlPersistenceStatus.dataset.state = 'success';
      } catch (error) {
        kmlPersistenceStatus.textContent = `Não foi possível carregar as áreas: ${error.message}`;
        kmlPersistenceStatus.dataset.state = 'error';
        console.error('Falha ao carregar áreas KML:', error);
      }
    }

    function xmlEscape(value) {
      return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
      })[character]);
    }

    function kmlCoordinates(ring) {
      const points = ring.map(([longitude, latitude]) => [Number(longitude), Number(latitude)]);
      if (points.length < 3 || points.some(point => !point.every(Number.isFinite))) {
        throw new Error('Uma das áreas contém coordenadas inválidas.');
      }
      const first = points[0];
      const last = points[points.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) points.push([...first]);
      return points.map(([longitude, latitude]) => `${longitude.toFixed(7)},${latitude.toFixed(7)},0`).join(' ');
    }

    function kmlPolygon(coordinates) {
      if (!Array.isArray(coordinates) || !coordinates.length) throw new Error('Uma das áreas não contém um contorno válido.');
      const outer = `<outerBoundaryIs><LinearRing><coordinates>${kmlCoordinates(coordinates[0])}</coordinates></LinearRing></outerBoundaryIs>`;
      const inner = coordinates.slice(1).map(ring => `<innerBoundaryIs><LinearRing><coordinates>${kmlCoordinates(ring)}</coordinates></LinearRing></innerBoundaryIs>`).join('');
      return `<Polygon><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>${outer}${inner}</Polygon>`;
    }

    function geometryToKml(geometry) {
      if (geometry.type === 'Polygon') return kmlPolygon(geometry.coordinates);
      if (geometry.type === 'MultiPolygon') return `<MultiGeometry>${geometry.coordinates.map(kmlPolygon).join('')}</MultiGeometry>`;
      throw new Error('O KML aceita somente polígonos.');
    }

    function safeKmlFilename() {
      return (kmlDocumentName.value || 'areas_radar').trim().replace(/\.kml$/i, '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'areas_radar';
    }

    function kmlAlertExtendedData(alert) {
      if (!alert) return '';
      const values = [
        ['nivel_alerta', alert.level], ['categoria_evento', alert.category],
        ['evento_monitorado', alert.event], ['local_alerta', alert.location],
        ['horario', alert.startTime], ['vigencia_final', alert.endDateTime || alert.endTime],
        ['mensagem_alerta', alert.message]
      ].filter(([, value]) => value);
      return `<ExtendedData>${values.map(([key, value]) => `<Data name="${key}"><value>${xmlEscape(value)}</value></Data>`).join('')}</ExtendedData>`;
    }

    function downloadKml() {
      const layers = editableAreas.getLayers();
      if (!layers.length) return;
      const placemarks = layers.map((layer, index) => {
        const feature = layer.toGeoJSON();
        const name = layer.kmlName || `Área ${index + 1}`;
        const style = layer.kmlAlert ? `#alert-${layer.kmlAlert.level}` : '#areaStyle';
        return `<Placemark><name>${xmlEscape(name)}</name><styleUrl>${style}</styleUrl>${kmlAlertExtendedData(layer.kmlAlert)}${geometryToKml(feature.geometry)}</Placemark>`;
      }).join('\n');
      const documentName = kmlDocumentName.value.trim() || 'Áreas de radar';
      const kml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>',
        `<name>${xmlEscape(documentName)}</name>`,
        '<Style id="areaStyle"><LineStyle><color>ff008cf2</color><width>2</width></LineStyle><PolyStyle><color>00008cf2</color></PolyStyle></Style>',
        '<Style id="alert-amarelo"><LineStyle><color>ff00d4ff</color><width>2</width></LineStyle><PolyStyle><color>0000d4ff</color></PolyStyle></Style>',
        '<Style id="alert-laranja"><LineStyle><color>ff008cf2</color><width>2</width></LineStyle><PolyStyle><color>00008cf2</color></PolyStyle></Style>',
        '<Style id="alert-vermelho"><LineStyle><color>ff4343ea</color><width>2</width></LineStyle><PolyStyle><color>004343ea</color></PolyStyle></Style>',
        placemarks,
        '</Document></kml>'
      ].join('\n');
      const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${safeKmlFilename()}.kml`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
      const generation = ++state.overlayGeneration;
      if (!sweep || !location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
        removeRadarOverlay(state);
        return;
      }
      try {
        const raster = await createGeoreferencedRaster(sweep, location, state, generation);
        if (!raster || generation !== state.overlayGeneration) return;
        const nextUrl = URL.createObjectURL(raster.blob);
        const nextOverlay = L.imageOverlay(nextUrl, raster.bounds, {
          pane: 'radarPane', opacity: state.opacity, interactive: false, className: 'leaflet-radar-overlay'
        });
        nextOverlay.once('error', () => {
          if (state.overlay !== nextOverlay) return;
          map.removeLayer(nextOverlay);
          URL.revokeObjectURL(nextUrl);
          state.overlay = null;
          state.overlayUrl = null;
          status.textContent = `Não foi possível exibir ${state.label} no mapa.`;
        });
        const previousOverlay = state.overlay;
        const previousUrl = state.overlayUrl;
        state.overlay = nextOverlay;
        state.overlayUrl = nextUrl;
        state.bounds = raster.bounds;
        if (previousOverlay) map.removeLayer(previousOverlay);
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        if (state.centerMarker) map.removeLayer(state.centerMarker);
        state.centerMarker = L.circleMarker([location.latitude, location.longitude], {
          radius: 4, color: '#ffffff', weight: 1, fillColor: state.color, fillOpacity: 1, interactive: false
        });
        if (state.visible) {
          nextOverlay.addTo(map);
          state.centerMarker.addTo(map);
        }
      } catch (error) {
        if (generation === state.overlayGeneration) status.textContent = `Não foi possível renderizar ${state.label}: ${error.message}`;
      }
    }

    async function loadVolume(file, { key, label, visible, color, fileKey = file.name }, shouldCommit = () => true) {
      status.textContent = `Lendo volume de ${label} e descompactando os dados…`;
      try {
        const isH5 = /\.(h5|hdf5)$/i.test(file.name);
        const volume = isH5 ? await parseOdimH5(file) : await parseRainbowVolume(file);
        if (!shouldCommit()) return;
        const previous = radarStates.get(key);
        const selectedField = previous && volume.fields.includes(previous.selectedField)
          ? previous.selectedField : volume.fields.includes('TH') ? 'TH' : volume.fields[0];
        const selectedElevation = previous && previous.selectedElevation < volume.parsed.length ? previous.selectedElevation : 0;
        const state = {
          key, label, color, visible, fileKey, info: `${volume.info || file.name} · ${volume.parsed.length} cortes`,
          sweeps: volume.parsed, fields: volume.fields, location: volume.location,
          selectedField, selectedElevation, overlay: previous?.overlay || null,
          overlayUrl: previous?.overlayUrl || null, centerMarker: previous?.centerMarker || null,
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
      }, shouldCommit);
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
      const files = [...remoteFilesById.values()]
        .filter(file => file.source === source)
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
        updateRadarNotifications(files);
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
          const selectedFile = config.select.value.startsWith('auto:') ? sourceFiles[0] : remoteFilesById.get(config.select.value);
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

    window.addEventListener('radar-alert-dialog-close', () => {
      alertDialogIsOpen = false;
      activeAlertLayer = null;
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      await loadVolume(file, { key: 'manual', label: 'Arquivo local', visible: true, color: '#d5a126' });
    });

    exportKmlButton.addEventListener('click', () => {
      try { downloadKml(); }
      catch (error) { status.textContent = `Não foi possível gerar o KML: ${error.message}`; }
    });
    logoutButton.addEventListener('click', async () => {
      logoutButton.disabled = true;
      try { await fetch('/api/auth/logout', { method: 'POST' }); }
      finally { location.replace('/login'); }
    });
    alertGenerateButton.addEventListener('click', generateKmlAlert);
    alertSaveButton.addEventListener('click', () => { void saveKmlAlert(); });
    alertCopyButton.addEventListener('click', () => { void copyAlertMessage(); });
    clearKmlButton.addEventListener('click', async () => {
      const layers = editableAreas.getLayers();
      clearKmlButton.disabled = true;
      for (const layer of layers) {
        try { await deleteKmlArea(layer); }
        catch (error) { showKmlPersistenceError(error); }
      }
      renderKmlAreaList();
    });
    renderKmlAreaList();
    void loadSavedKmlAreas();

    void refreshRemoteFiles();
    setInterval(() => { void refreshRemoteFiles(); }, 30_000);
