import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Label, Select, Slider, Switch, Tooltip } from 'radix-ui';
import './design.css';

const todayInSaoPaulo = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const CHAPECO_FIELDS = ['dBZ', 'dBuZ', 'KDP', 'PhiDP', 'uPhiDP', 'RhoHV', 'V', 'W', 'ZDR'];

function RadixSelect({ id, value, onValueChange, items, placeholder, disabled = false, ariaLabel }) {
  return <Select.Root value={value} onValueChange={onValueChange} disabled={disabled}>
    <Select.Trigger id={id} className="native-control radix-select-trigger" aria-label={ariaLabel}>
      <Select.Value placeholder={placeholder} />
      <Select.Icon aria-hidden="true">⌄</Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Content className="radix-select-content" position="popper" sideOffset={5} collisionPadding={8}>
        <Select.Viewport className="radix-select-viewport">
          {items.map(item => <Select.Item className="radix-select-item" key={item.value} value={item.value} disabled={item.disabled}>
            <Select.ItemText>{item.label}</Select.ItemText>
            <Select.ItemIndicator className="radix-select-item-indicator" aria-hidden="true">✓</Select.ItemIndicator>
          </Select.Item>)}
        </Select.Viewport>
      </Select.Content>
    </Select.Portal>
  </Select.Root>;
}

function RadixTooltip({ children, content, side = 'top' }) {
  return <Tooltip.Root>
    <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content className="radix-tooltip" side={side} sideOffset={6}>{content}</Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>;
}

function LegacyBridge() {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      import('./legacy-app.js').catch(error => console.error('Falha ao iniciar o visualizador POA:', error));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div className="legacy-bridge" aria-hidden="true">
    <input id="show-chapeco" type="checkbox" defaultChecked />
    <select id="file-chapeco"><option value="auto:chapeco">Mais recente</option></select>
    <button id="loop-chapeco" type="button" />
    <input id="show-poa" type="checkbox" defaultChecked />
    <select id="file-poa"><option value="auto:poa">Mais recente</option></select>
    <button id="loop-poa" type="button" />
    <div id="status">Aguardando o primeiro volume…</div>
    <div id="ingest-status">Conectando ao GCS…</div>
  </div>;
}

function ObservedText({ id, fallback }) {
  const [text, setText] = useState(fallback);
  useEffect(() => {
    const node = document.getElementById(id);
    if (!node) return undefined;
    const sync = () => setText(node.textContent || fallback);
    const observer = new MutationObserver(sync);
    observer.observe(node, { childList: true, characterData: true, subtree: true });
    sync();
    return () => observer.disconnect();
  }, [id, fallback]);
  return <span>{text}</span>;
}

function RadarPanel({ source, label }) {
  const [files, setFiles] = useState([{ value: 'auto:' + source, label: 'Mais recente - automatico' }]);
  const [selected, setSelected] = useState('auto:' + source);
  const [visible, setVisible] = useState(true);
  const [looping, setLooping] = useState(false);
  const [card, setCard] = useState(null);
  const [historyDate, setHistoryDate] = useState(todayInSaoPaulo);
  const [historyFiles, setHistoryFiles] = useState([]);
  const [historySelection, setHistorySelection] = useState('');
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    const updateOptions = event => {
      const detail = event.detail || {};
      if (detail.source !== source) return;
      setFiles((detail.items || []).map(item => ({ value: item.value, label: item.label })));
      if (detail.selected) setSelected(detail.selected);
    };
    const updateLoop = event => { if (event.detail?.source === source) setLooping(Boolean(event.detail.looping)); };
    const updateCards = event => setCard((event.detail || []).find(item => item.key === source) || null);
    window.addEventListener('radar-source-options', updateOptions);
    window.addEventListener('radar-loop-state', updateLoop);
    window.addEventListener('radar-states-changed', updateCards);
    return () => {
      window.removeEventListener('radar-source-options', updateOptions);
      window.removeEventListener('radar-loop-state', updateLoop);
      window.removeEventListener('radar-states-changed', updateCards);
    };
  }, [source]);

  useEffect(() => {
    if (!historyDate) return undefined;
    const controller = new AbortController();
    setHistoryFiles([]);
    setHistorySelection('');
    setHistoryError('');
    fetch('/api/radars/history?source=' + encodeURIComponent(source) + '&date=' + encodeURIComponent(historyDate), { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Falha HTTP ' + response.status);
        return result.files || [];
      })
      .then(items => setHistoryFiles(items.map(file => ({
        ...file,
        value: file.name + '|' + file.modifiedAt,
        label: new Date(file.modifiedAt).toLocaleTimeString('pt-BR') + ' - ' + file.name
      }))))
      .catch(error => { if (error.name !== 'AbortError') setHistoryError(error.message); });
    return () => controller.abort();
  }, [historyDate, source]);

  const send = (control, value) => window.dispatchEvent(new CustomEvent('react-radar-control', { detail: { key: source, control, value } }));
  const changeVisibility = value => {
    setVisible(value);
    const input = document.getElementById('show-' + source);
    input.checked = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const changeSelection = value => {
    setSelected(value);
    const select = document.getElementById('file-' + source);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const selectHistory = value => {
    if (value === '__empty__') return;
    setHistorySelection(value);
    const file = historyFiles.find(item => item.value === value);
    if (file) window.dispatchEvent(new CustomEvent('radar-history-frame-selected', { detail: { source, file, date: historyDate } }));
  };
  const fields = source === 'chapeco' ? CHAPECO_FIELDS : (card?.fields || []);
  const elevations = card?.elevations || [];
  const historyItems = historyFiles.length
    ? historyFiles.map(file => ({ value: file.value, label: file.label }))
    : [{ value: '__empty__', label: historyError ? 'Falha ao consultar histórico' : 'Nenhum volume disponível', disabled: true }];

  return <section className="section-block radar-stations">
    <div className="section-title-row"><div><span className="eyebrow">RADAR METEOROLOGICO</span><h1>{label}</h1></div></div>
    <div className="radar-toggle-row">
      <div className="visibility-control">
        <Label.Root className="visibility-label" htmlFor={`visibility-${source}`}>Exibir camada</Label.Root>
        <Switch.Root id={`visibility-${source}`} className="radix-switch" checked={visible} onCheckedChange={changeVisibility} aria-label={`Exibir radar ${label}`}>
          <Switch.Thumb className="radix-switch-thumb" />
        </Switch.Root>
      </div>
      <RadixTooltip content={looping ? 'Pausar reprodução' : 'Reproduzir volumes em sequência'}>
        <button className="button button-subtle" type="button" onClick={() => document.getElementById('loop-' + source)?.click()}>{looping ? 'Pausar loop' : 'Reproduzir loop'}</button>
      </RadixTooltip>
    </div>
    <div className="control-field">
      <Label.Root className="field-label" htmlFor={`volume-${source}`}>Volume mais recente ou salvo</Label.Root>
      <RadixSelect id={`volume-${source}`} value={selected} onValueChange={changeSelection} ariaLabel={`Volume do radar ${label}`} placeholder="Selecione um volume" items={files} />
    </div>
    {source === 'chapeco' && <div className="control-field">
      <Label.Root className="field-label" htmlFor="field-chapeco">Campo</Label.Root>
      <RadixSelect id="field-chapeco" value={card?.selectedField || 'dBZ'} disabled={!card} onValueChange={value => send('field', value)} ariaLabel="Campo do radar Chapecó" items={fields.map(field => ({ value: field, label: field }))} />
    </div>}
    {card && <>
      {source !== 'chapeco' && <div className="control-field">
        <Label.Root className="field-label" htmlFor={`field-${source}`}>Campo</Label.Root>
        <RadixSelect id={`field-${source}`} value={card.selectedField} onValueChange={value => send('field', value)} ariaLabel={`Campo do radar ${label}`} items={fields.map(field => ({ value: field, label: field }))} />
      </div>}
      <div className="control-field">
        <Label.Root className="field-label" htmlFor={`elevation-${source}`}>Elevação</Label.Root>
        <RadixSelect id={`elevation-${source}`} value={String(card.selectedElevation)} onValueChange={value => send('elevation', value)} ariaLabel={`Elevação do radar ${label}`} items={elevations} />
      </div>
      <div className="control-field">
        <Label.Root className="field-label" htmlFor={`opacity-${source}`}><span>Opacidade</span><strong>{Math.round(card.opacity * 100)}%</strong></Label.Root>
        <Slider.Root id={`opacity-${source}`} className="radix-slider" value={[Math.round(card.opacity * 100)]} min={0} max={100} step={5} onValueChange={([value]) => send('opacity', value)} aria-label={`Opacidade do radar ${label}`}>
          <Slider.Track className="radix-slider-track"><Slider.Range className="radix-slider-range" /></Slider.Track>
          <Slider.Thumb className="radix-slider-thumb" aria-label={`Opacidade do radar ${label}`} />
        </Slider.Root>
      </div>
      <p className="radar-card-info">{card.info}</p>
    </>}
    <div className="history-controls">
      <div className="control-field">
        <Label.Root className="field-label" htmlFor={`history-date-${source}`}>Histórico (últimos 7 dias)</Label.Root>
        <input id={`history-date-${source}`} className="native-control" type="date" value={historyDate} max={todayInSaoPaulo()} onChange={event => setHistoryDate(event.target.value)} />
      </div>
      <div className="control-field">
        <Label.Root className="field-label" htmlFor={`history-volume-${source}`}>Volume do dia</Label.Root>
        <RadixSelect id={`history-volume-${source}`} value={historySelection || '__empty__'} onValueChange={selectHistory} disabled={!historyFiles.length} ariaLabel={`Volume histórico do radar ${label}`} placeholder="Selecione um horário" items={historyItems} />
      </div>
      {historyError && <span className="history-message is-error">{historyError}</span>}
    </div>
  </section>;
}

const FIELD_LEGENDS = {
  dBZ: ['REFLETIVIDADE', 'dBZ', '0', '20', '40', '70+', 'linear-gradient(90deg,#26374a,#264b91,#1869d2,#13b8d1,#19a64a,#e5d820,#ed8420,#d52c26,#e546c1)'],
  dBuZ: ['REFLETIVIDADE SEM FILTRO', 'dBZ', '−30', '0', '30', '70+', 'linear-gradient(90deg,#26374a,#264b91,#1869d2,#13b8d1,#19a64a,#e5d820,#ed8420,#d52c26,#e546c1)'],
  TH: ['REFLETIVIDADE SEM CORREÇÃO', 'dBZ', '−30', '0', '30', '70+', 'linear-gradient(90deg,#26374a,#264b91,#1869d2,#13b8d1,#19a64a,#e5d820,#ed8420,#d52c26,#e546c1)'],
  DBZH: ['REFLETIVIDADE CORRIGIDA', 'dBZ', '0', '20', '40', '70+', 'linear-gradient(90deg,#26374a,#264b91,#1869d2,#13b8d1,#19a64a,#e5d820,#ed8420,#d52c26,#e546c1)'],
  V: ['VELOCIDADE RADIAL', 'm/s', '−32', '−16', '0', '+16', '+32', 'linear-gradient(90deg,#264b91,#18b4d2,#ebeee1,#ed8420,#d52c26)'],
  KDP: ['FASE DIFERENCIAL ESPECÍFICA', '°/km', '−2', '−1', '0', '+1', '+2', 'linear-gradient(90deg,#264b91,#18b4d2,#ebeee1,#ed8420,#d52c26)'],
  ZDR: ['REFLETIVIDADE DIFERENCIAL', 'dB', '−8', '−4', '0', '+6', '+12', 'linear-gradient(90deg,#264b91,#18b4d2,#ebeee1,#ed8420,#d52c26)'],
  PhiDP: ['FASE DIFERENCIAL', '°', '0', '90', '180', '270', '360', 'linear-gradient(90deg,#264b91,#18b4d2,#19a64a,#e5d820,#d52c26,#dc41be,#264b91)'],
  uPhiDP: ['FASE DIFERENCIAL SEM FILTRO', '°', '0', '90', '180', '270', '360', 'linear-gradient(90deg,#264b91,#18b4d2,#19a64a,#e5d820,#d52c26,#dc41be,#264b91)'],
  RhoHV: ['CORRELAÇÃO H/V', '0–1', '0', '0,25', '0,5', '0,75', '1', 'linear-gradient(90deg,#261966,#264b91,#18b4d2,#19a64a,#e5d820)'],
  W: ['LARGURA ESPECTRAL', 'm/s', '0', '4', '8', '12', '16', 'linear-gradient(90deg,#264b91,#18b4d2,#e5d820,#d52c26)']
};

function MapCanvas() {
  const [radars, setRadars] = useState([]);
  useEffect(() => {
    const update = event => setRadars(event.detail || []);
    window.addEventListener('radar-states-changed', update);
    return () => window.removeEventListener('radar-states-changed', update);
  }, []);
  const zoom = delta => window.dispatchEvent(new CustomEvent('radar-map-zoom', { detail: { delta } }));
  const visible = radars.filter(radar => radar.visible && FIELD_LEGENDS[radar.selectedField]);
  return <><div id="map" className="map-canvas" aria-label="Mapa dos radares Chapeco e Porto Alegre" />
    <div className="map-zoom-controls">
      <RadixTooltip content="Aproximar mapa" side="left"><button type="button" aria-label="Aproximar mapa" onClick={() => zoom(1)}>+</button></RadixTooltip>
      <RadixTooltip content="Afastar mapa" side="left"><button type="button" aria-label="Afastar mapa" onClick={() => zoom(-1)}>−</button></RadixTooltip>
    </div>
    {visible.length > 0 && <aside className="map-legend">{visible.map(radar => {
      const [title, unit, ...rest] = FIELD_LEGENDS[radar.selectedField];
      const ticks = rest.slice(0, -1);
      const gradient = rest[rest.length - 1];
      return <div className="legend-entry" key={radar.key}><span className="legend-kicker">{radar.label} · {title} ({unit})</span><div className="legend-scale" style={{ background: gradient }} /><div className="legend-ticks">{ticks.map(tick => <span key={tick}>{tick}</span>)}</div></div>;
    })}</aside>}
    <div className="map-attribution">© OpenStreetMap contributors</div>
  </>;
}

function Dashboard() {
  return <Tooltip.Provider delayDuration={450}><div className="dashboard-shell"><header className="app-header"><div className="brand-lockup"><span className="brand-icon">RADAR</span><div><strong>Radares Meteorologicos</strong></div></div></header>
    <main className="dashboard-main"><aside className="control-dock"><div className="dock-scroll">
      <RadarPanel source="chapeco" label={'Chapec\u00f3'} />
      <RadarPanel source="poa" label="Porto Alegre (POA)" />
      <section className="menu-card-section system-section"><div className="system-status-content"><strong>Coleta dos radares</strong><ObservedText id="ingest-status" fallback="Conectando as fontes..." /><ObservedText id="status" fallback="Aguardando os primeiros volumes..." /></div></section>
    </div><footer className="dock-footer">Visualizador de radares</footer></aside><section className="map-stage"><MapCanvas /></section></main><LegacyBridge />
  </div></Tooltip.Provider>;
}

createRoot(document.getElementById('root')).render(<Dashboard />);
