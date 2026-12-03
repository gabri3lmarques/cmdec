import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion } from 'motion/react';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { Dialog } from '@animate-ui/react/primitives/radix-ui/dialog';
import { Popover } from '@animate-ui/react/primitives/radix-ui/popover';
import { Select } from '@animate-ui/react/primitives/radix-ui/select';
import { Slider } from '@animate-ui/react/primitives/radix-ui/slider';
import { Switch } from '@animate-ui/react/primitives/radix-ui/switch';
import { Accordion } from '@animate-ui/react/primitives/radix-ui/accordion';
import { ContextMenu } from '@animate-ui/react/primitives/radix-ui/context-menu';
import { DayPicker } from '@daypicker/react';
import { ptBR } from '@daypicker/react/locale/pt-BR';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, CloudRain, Clock3, Copy, Download, Eye, Layers3, MapPinned, Minus, Pause, Pencil, Play, Plus, Radio, Trash2, Waves, X, Bell } from 'lucide-react';
import '@daypicker/react/style.css';
import './design.css';

const ALERT_LEVELS = [
  { value: 'amarelo', label: 'Amarelo' },
  { value: 'laranja', label: 'Laranja' },
  { value: 'vermelho', label: 'Vermelho' }
];
const ALERT_CATEGORIES = [
  { value: 'Tempestade Local/Convectiva - Vendaval', label: '🌧️💨 Tempestade - vendaval' },
  { value: 'Tempestade Local/Convectiva - Granizo', label: '🌧️🧊 Tempestade - granizo' },
  { value: 'Vendaval', label: '💨 Vendaval' },
  { value: 'Chuvas Intensas', label: '🌧️ Chuvas intensas' }
];
const ALERT_EVENTS = [
  'tempestade c/ granizo e vento', 'tempestade c/ vento e granizo', 'chuva, granizo e vento',
  'chuva intensa', 'chuva volumosa', 'tempestade c/ granizo grande', 'chuva intensa e volumosa',
  'rajada de vento de xx-xx km/h', 'rajada acima de xx km/h', 'chuva e vento',
  'chuva, vento e granizo', 'granizo, vento e chuva', 'chuva persistente'
];

function LegacyBridge() {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      import('./legacy-app.js').catch(error => console.error('Falha ao iniciar o motor dos radares:', error));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="legacy-bridge" aria-hidden="true">
      <input id="show-chapeco" type="checkbox" defaultChecked />
      <select id="file-chapeco"><option value="auto:chapeco">Mais recente</option></select>
      <button id="loop-chapeco" type="button" />
      <input id="show-poa" type="checkbox" defaultChecked />
      <select id="file-poa"><option value="auto:poa">Mais recente</option></select>
      <button id="loop-poa" type="button" />
      <input id="rs-border-opacity" type="range" min="0" max="100" defaultValue="50" />
      <span id="rs-border-opacity-label">Opacidade da borda · 50%</span>
      <div id="status" />
      <div id="ingest-status" />
      <span id="kml-persistence-status" />
      <button id="alert-generate" type="button" />
      <button id="alert-save" type="button" disabled />
      <button id="alert-copy" type="button" />
      <select id="alert-level">{ALERT_LEVELS.map(level => <option key={level.value} value={level.value}>{level.label}</option>)}</select>
      <select id="alert-category">{ALERT_CATEGORIES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      <select id="alert-event">{ALERT_EVENTS.map(item => <option key={item} value={item}>{item}</option>)}</select>
      <input id="alert-location" />
      <input id="alert-start-time" />
      <input id="alert-end-time" />
      <textarea id="alert-message" />
      <span id="alert-copy-status" />
    </div>
  );
}

function LegacyText({ id, className = '', fallback = '' }) {
  const [text, setText] = useState(fallback);
  const [state, setState] = useState('');
  useEffect(() => {
    const node = document.getElementById(id);
    if (!node) return undefined;
    const sync = () => {
      setText(node.textContent || fallback);
      setState(node.dataset.state || '');
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(node, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-state'] });
    return () => observer.disconnect();
  }, [id, fallback]);
  return <span className={className} data-state={state}>{text}</span>;
}

function IconButton({ children, label, ...props }) {
  return <button className="icon-button" type="button" aria-label={label} title={label} {...props}>{children}</button>;
}

function RadixSelect({ value, options, onValueChange, label, placeholder, triggerClassName = '' }) {
  return (
    <Select.Root value={value == null ? '' : String(value)} onValueChange={onValueChange}>
      <Select.Trigger className={`radix-select-trigger${triggerClassName ? ` ${triggerClassName}` : ''}`} aria-label={label}>
        <Select.Value placeholder={placeholder} />
        <Select.Icon><ChevronDown size={15} aria-hidden="true" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content className="radix-select-content" position="popper" sideOffset={6}>
          <Select.Viewport>
            {options.map(option => (
              <Select.Item className={`radix-select-item${option.className ? ` ${option.className}` : ''}`} key={option.value} value={String(option.value)}>
                <Select.ItemText>{option.label}</Select.ItemText>
                <Select.ItemIndicator><Check size={14} aria-hidden="true" /></Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}

function brazilDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateFromKey(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day, 12);
}

function minuteOfDay(value) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const values = Object.fromEntries(parts.map(part => [part.type, Number(part.value)]));
  return values.hour * 60 + values.minute;
}

function formatRadarTime(value) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function RadarHistoryTimeline({ source, label }) {
  const today = brazilDateKey();
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(() => dateFromKey(today));
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [minute, setMinute] = useState(12 * 60);
  const [selectedFile, setSelectedFile] = useState(null);
  const minimumDate = dateFromKey(brazilDateKey(new Date(Date.now() - 6 * 86_400_000)));
  const maximumDate = dateFromKey(today);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setFiles([]);
    setSelectedFile(null);
    fetch(`/api/radars/history?source=${encodeURIComponent(source)}&date=${encodeURIComponent(date)}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Falha ao consultar o histórico.');
        return payload.files || [];
      })
      .then(items => {
        setFiles(items);
        if (items.length) setMinute(minuteOfDay(items.at(-1).modifiedAt));
      })
      .catch(fetchError => { if (fetchError.name !== 'AbortError') setError(fetchError.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [source, date]);

  const chooseFrame = value => {
    if (!files.length) return;
    const target = Number(value);
    const nearest = files.reduce((best, file) => {
      const time = minuteOfDay(file.modifiedAt);
      const distance = Math.abs(time - target);
      return !best || distance < best.distance ? { file, distance } : best;
    }, null)?.file;
    if (!nearest) return;
    setSelectedFile(nearest);
    setMinute(minuteOfDay(nearest.modifiedAt));
    window.dispatchEvent(new CustomEvent('radar-history-frame-selected', { detail: { source, file: nearest, date } }));
  };

  return (
    <section className="history-timeline" aria-label={`Histórico do radar ${label}`}>
      <div className="history-heading"><span><Clock3 size={14} />Histórico</span><span>{loading ? 'Buscando...' : `${files.length} ${files.length === 1 ? 'imagem' : 'imagens'}`}</span></div>
      <Popover.Root open={calendarOpen} onOpenChange={setCalendarOpen}>
        <Popover.Trigger asChild><button className="picker-trigger history-date-trigger" type="button"><CalendarDays size={14} /><span>{new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'full' }).format(dateFromKey(date))}</span><ChevronDown size={14} /></button></Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="picker-popover history-calendar-popover" side="bottom" align="start" sideOffset={6}>
            <div className="calendar-heading">
              <button className="calendar-nav" type="button" aria-label="Mês anterior" onClick={() => setMonth(current => new Date(current.getFullYear(), current.getMonth() - 1, 1))}><ChevronLeft size={16} /></button>
              <strong>{new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(month)}</strong>
              <button className="calendar-nav" type="button" aria-label="Próximo mês" onClick={() => setMonth(current => new Date(current.getFullYear(), current.getMonth() + 1, 1))}><ChevronRight size={16} /></button>
            </div>
            <DayPicker className="radix-calendar" mode="single" month={month} onMonthChange={setMonth} selected={dateFromKey(date)} onSelect={day => {
              if (!day) return;
              setDate(makeDateKey(day));
              setCalendarOpen(false);
            }} disabled={{ before: minimumDate, after: maximumDate }} showOutsideDays hideNavigation locale={ptBR} weekStartsOn={0} animate />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <div className="history-slider-label"><span>{`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`}</span><span>{selectedFile ? `Imagem disponível às ${formatRadarTime(selectedFile.modifiedAt)}` : 'Escolha um horário'}</span></div>
      <Slider.Root className="radix-slider history-slider" value={[minute]} min={0} max={1439} step={1} disabled={loading || !files.length} onValueChange={values => setMinute(Number(values[0]))} onValueCommit={values => chooseFrame(values[0])}>
        <Slider.Track className="radix-slider-track"><Slider.Range className="radix-slider-range" /></Slider.Track>
        <Slider.Thumb className="radix-slider-thumb" aria-label={`Horário do histórico de ${label}`} />
      </Slider.Root>
      <div className="history-hour-labels"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:59</span></div>
      {error && <span className="history-message is-error">{error}</span>}
      {!loading && !error && !files.length && <span className="history-message">Nenhuma imagem disponível neste dia.</span>}
    </section>
  );
}

function SourceCard({ source, label, color, options, selected, visible, looping, card, onVisible, onSelect, onLoop }) {
  return (
    <Accordion.Item value={source} className="source-card" style={{ '--source-color': color }}>
      <div className="source-card-head">
        <Accordion.Header className="source-accordion-header">
          <Accordion.Trigger className="source-accordion-trigger">
            <span className="source-mark" aria-hidden="true"><Radio size={15} /></span>
            <span className="source-heading"><strong>{label}</strong><span>{'Radar meteorol\u00f3gico'}</span></span>
            <ChevronDown className="source-accordion-chevron" size={16} aria-hidden="true" />
          </Accordion.Trigger>
        </Accordion.Header>
        <Switch.Root className="radix-switch" checked={visible} onCheckedChange={onVisible} aria-label={'Exibir radar ' + label}>
          <Switch.Thumb className="radix-switch-thumb" />
        </Switch.Root>
      </div>
      <Accordion.Content className="source-accordion-content">
        <div className="source-card-controls">
          <RadixSelect label={'Volume de ' + label} value={selected} options={options} onValueChange={onSelect} />
          <button className={'button button-subtle source-loop' + (looping ? ' is-active' : '')} type="button" onClick={onLoop} aria-pressed={looping}>
            {looping ? <Pause size={14} /> : <Play size={14} />}{looping ? 'Pausar' : 'Loop'}
          </button>
        </div>
        <RadarHistoryTimeline source={source} label={label} />
        {card && <RadarCard card={card} />}
      </Accordion.Content>
    </Accordion.Item>
  );
}

function RadarOpacitySlider({ card, value, onChange }) {
  return (
    <label className="control-field radar-opacity">
      <span className="field-label"><span>Opacidade do radar</span><strong>{value}%</strong></span>
      <Slider.Root className="radix-slider" value={[value]} min={0} max={100} step={5} onValueChange={values => onChange(Number(values[0]))}>
        <Slider.Track className="radix-slider-track"><Slider.Range className="radix-slider-range" /></Slider.Track>
        <Slider.Thumb className="radix-slider-thumb" aria-label={`Opacidade do radar ${card.label}`} />
      </Slider.Root>
    </label>
  );
}

function RadarCard({ card }) {
  const [opacity, setOpacity] = useState(Math.round(card.opacity * 100));
  useEffect(() => setOpacity(Math.round(card.opacity * 100)), [card.opacity]);
  const send = (control, value) => window.dispatchEvent(new CustomEvent('react-radar-control', { detail: { key: card.key, control, value } }));
  const fields = card.fields.map(field => ({ value: field, label: field === 'TH' ? 'TH · refletividade bruta' : field === 'DBZH' ? 'DBZH · refletividade corrigida' : field }));
  const elevations = card.elevations.map(item => ({ value: item.value, label: item.label }));

  return (
    <article className="radar-config-card">
      <div className="config-card-title"><span className="config-card-icon"><Waves size={15} /></span><strong>{card.label}</strong></div>
      <label className="control-field"><span className="field-label">Campo</span><RadixSelect label={`Campo do radar ${card.label}`} value={card.selectedField} options={fields} onValueChange={value => send('field', value)} /></label>
      <label className="control-field"><span className="field-label">Elevação</span><RadixSelect label={`Elevação do radar ${card.label}`} value={card.selectedElevation} options={elevations} onValueChange={value => send('elevation', value)} /></label>
      <RadarOpacitySlider card={card} value={opacity} onChange={next => { setOpacity(next); send('opacity', next); }} />
      <span className="radar-card-info">{card.info}</span>
    </article>
  );
}

function RadarControls({ sourceOptions, sourceSelection, sourceVisibility, loops, onVisible, onSelect, onLoop }) {
  const [cards, setCards] = useState([]);
  useEffect(() => {
    const update = event => setCards(Array.isArray(event.detail) ? event.detail : []);
    window.addEventListener('radar-states-changed', update);
    return () => window.removeEventListener('radar-states-changed', update);
  }, []);
  if (!cards.length) return <div className="empty-radars"><span className="loading-orbit" />Aguardando os primeiros volumes</div>;
  const getCard = source => cards.find(card => card.key === source);
  return (
    <Accordion.Root type="multiple" className="radar-accordion-list">
      <SourceCard source="chapeco" label={'Chapec\u00f3'} color="#38bdf8" options={sourceOptions.chapeco.length ? sourceOptions.chapeco : [{ value: 'auto:chapeco', label: 'Mais recente \u00b7 autom\u00e1tico' }]} selected={sourceSelection.chapeco} visible={sourceVisibility.chapeco} looping={loops.chapeco} card={getCard('chapeco')} onVisible={value => onVisible('chapeco', value)} onSelect={value => onSelect('chapeco', value)} onLoop={() => onLoop('chapeco')} />
      <SourceCard source="poa" label="Porto Alegre" color="#a78bfa" options={sourceOptions.poa.length ? sourceOptions.poa : [{ value: 'auto:poa', label: 'Mais recente \u00b7 autom\u00e1tico' }]} selected={sourceSelection.poa} visible={sourceVisibility.poa} looping={loops.poa} card={getCard('poa')} onVisible={value => onVisible('poa', value)} onSelect={value => onSelect('poa', value)} onLoop={() => onLoop('poa')} />
    </Accordion.Root>
  );
}

function StateOpacityControl() {
  const [opacity, setOpacity] = useState(50);
  const update = value => {
    setOpacity(value);
    const input = document.getElementById('rs-border-opacity');
    if (!input) return;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  return (
    <div className="boundary-card">
      <div className="boundary-heading"><span className="boundary-icon"><MapPinned size={15} /></span><div><strong>Limite do Rio Grande do Sul</strong><span>Contorno estadual</span></div><span className="boundary-value">{opacity}%</span></div>
      <Slider.Root className="radix-slider" value={[opacity]} min={0} max={100} step={5} onValueChange={values => update(Number(values[0]))}>
        <Slider.Track className="radix-slider-track"><Slider.Range className="radix-slider-range" /></Slider.Track>
        <Slider.Thumb className="radix-slider-thumb" aria-label="Opacidade do limite do Rio Grande do Sul" />
      </Slider.Root>
    </div>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [toast, setToast] = useState('');
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const update = event => {
      const next = event.detail?.items || [];
      setItems(next);
      setUnread(next.filter(item => !item.read).length);
    };
    const updateToast = event => {
      setToast(event.detail?.message || 'Volumes de radar atualizados');
      window.setTimeout(() => setToast(''), 2100);
    };
    window.addEventListener('radar-notifications-changed', update);
    window.addEventListener('radar-update-toast', updateToast);
    return () => {
      window.removeEventListener('radar-notifications-changed', update);
      window.removeEventListener('radar-update-toast', updateToast);
    };
  }, []);
  return (
    <>
      <Popover.Root open={open} onOpenChange={next => {
        setOpen(next);
        if (next) window.dispatchEvent(new CustomEvent('radar-notifications-opened'));
      }}>
        <Popover.Trigger asChild>
          <button id="notification-toggle" className="icon-button notification-trigger" type="button" aria-label="Notificações" title="Notificações">
            <Bell size={17} />{unread > 0 && <span className="notification-count">{unread > 9 ? '9+' : unread}</span>}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content id="notification-center" className="notification-popover" side="bottom" align="end" sideOffset={10}>
            <div className="popover-heading"><div><span className="eyebrow">CENTRAL</span><h2>Notificações</h2><p>{items.length ? `${items.length} atualizações recentes` : 'Atualizações recentes dos radares'}</p></div><Popover.Close className="icon-button" aria-label="Fechar notificações"><X size={15} /></Popover.Close></div>
            <div className="notification-items" aria-live="polite">
              {items.length === 0 ? <div className="notification-empty">Nenhuma atualização registrada.</div> : items.map(item => (
                <article className={`notification-row${item.read ? '' : ' is-unread'}`} key={item.id}>
                  <span className="notification-radar-icon"><Radio size={14} /></span>
                  <div><strong>{item.source === 'poa' ? 'Porto Alegre' : 'Chapecó'}</strong><span>{item.time}</span></div>
                  <IconButton label="Excluir notificação" onClick={() => window.dispatchEvent(new CustomEvent('radar-notification-delete', { detail: { id: item.id } }))}><Trash2 size={14} /></IconButton>
                </article>
              ))}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <AnimatePresence>{toast && <motion.div className="radar-toast" role="status" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}><span className="status-dot" />{toast}</motion.div>}</AnimatePresence>
    </>
  );
}

function KmlAreas() {
  const [areas, setAreas] = useState([]);
  const [documentName, setDocumentName] = useState('areas_radar');
  const [hoveredAreaId, setHoveredAreaId] = useState(null);
  const [activeAreaId, setActiveAreaId] = useState(null);
  const [editingAreaId, setEditingAreaId] = useState(null);
  useEffect(() => {
    const update = event => setAreas(event.detail || []);
    const hover = event => setHoveredAreaId(event.detail?.active ? String(event.detail.id ?? event.detail.layer?._leaflet_id) : null);
    const contextState = event => {
      const layer = event.detail?.layer;
      if (!layer) return;
      const id = String(layer._leaflet_id);
      setActiveAreaId(event.detail.active ? id : current => current === id ? null : current);
    };
    window.addEventListener('radar-kml-areas-changed', update);
    window.addEventListener('radar-kml-area-hover', hover);
    window.addEventListener('radar-kml-context-state', contextState);
    return () => {
      window.removeEventListener('radar-kml-areas-changed', update);
      window.removeEventListener('radar-kml-area-hover', hover);
      window.removeEventListener('radar-kml-context-state', contextState);
    };
  }, []);
  const setAreaHover = (area, active) => {
    const id = String(area.id);
    setHoveredAreaId(current => active ? id : current === id ? null : current);
    window.dispatchEvent(new CustomEvent('radar-kml-area-hover', { detail: { layer: area.layer, id, active } }));
  };
  const openAreaMenu = area => window.dispatchEvent(new CustomEvent('radar-kml-context-open', { detail: { layer: area.layer } }));
  return (
    <section className="menu-card-section areas-section">
      <Accordion.Root type="single" collapsible className="menu-card-accordion">
        <Accordion.Item value="areas" className="source-card menu-accordion-item">
          <Accordion.Header className="source-accordion-header menu-accordion-header">
            <Accordion.Trigger className="source-accordion-trigger">
              <span className="source-mark"><MapPinned size={15} /></span>
              <span className="source-heading"><strong>{'\u00c1reas de aten\u00e7\u00e3o'}</strong><span>Desenho no mapa</span></span>
              <span className="area-count">{areas.length.toString().padStart(2, '0')}</span>
              <ChevronDown className="source-accordion-chevron" size={16} aria-hidden="true" />
            </Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Content forceMount className="source-accordion-content menu-accordion-content">
            <p className="section-description">{'Desenhe uma \u00e1rea no mapa para cadastrar um alerta, editar os v\u00e9rtices ou exportar em KML.'}</p>
            <label className="control-field document-name"><span className="field-label">Nome do arquivo KML</span><input id="kml-document-name" value={documentName} maxLength={80} onChange={event => setDocumentName(event.target.value)} /></label>
            <div className="area-list" aria-live="polite">
              {areas.length === 0 ? <div className="area-empty"><MapPinned size={17} /><span>{'Nenhuma \u00e1rea desenhada'}</span></div> : areas.map((area, index) => (
                <div className={`area-item${hoveredAreaId === String(area.id) ? ' is-hovered' : ''}${activeAreaId === String(area.id) ? ' is-active' : ''}`} key={area.id} onMouseEnter={() => setAreaHover(area, true)} onMouseLeave={() => setAreaHover(area, false)} onClick={() => openAreaMenu(area)}>
                  <span className="area-index">{String(index + 1).padStart(2, '0')}</span>
                  {editingAreaId === String(area.id) ? <input aria-label={'Nome da \u00e1rea ' + (index + 1)} autoFocus defaultValue={area.name} onClick={event => event.stopPropagation()} onChange={event => window.dispatchEvent(new CustomEvent('radar-kml-rename', { detail: { id: area.id, layer: area.layer, name: event.target.value } }))} onBlur={event => { window.dispatchEvent(new CustomEvent('radar-kml-rename-commit', { detail: { layer: area.layer, name: event.target.value } })); setEditingAreaId(null); }} /> : <button className="area-name" type="button" onClick={event => { event.stopPropagation(); openAreaMenu(area); }}>{area.name}</button>}
                  <button className="area-rename" type="button" aria-label={'Renomear \u00e1rea ' + (index + 1)} onClick={event => { event.stopPropagation(); setEditingAreaId(String(area.id)); }}><Pencil size={12} /></button>
                  {area.level && <span className={'alert-chip level-' + area.level}>{area.level}</span>}
                </div>
              ))}
            </div>
            <div className="persistence-line"><span className="status-dot" /><LegacyText id="kml-persistence-status" fallback="Conectando ao banco de dados\u2026" /></div>
            <div className="button-row">
              <button id="export-kml" className="button button-primary" type="button" disabled={!areas.length}><Download size={15} />Exportar KML</button>
              <button id="clear-kml" className="button button-subtle" type="button" disabled={!areas.length}><Trash2 size={14} />Limpar</button>
            </div>
          </Accordion.Content>
        </Accordion.Item>
      </Accordion.Root>
    </section>
  );
}

function AlertSelect({ id, label, value, options, onChange }) {
  const isAlertLevel = id === 'alert-level';
  const selectOptions = isAlertLevel ? options.map(option => ({ ...option, className: `alert-level-option level-${option.value}` })) : options;
  return <label className="dialog-field"><span>{label}</span><RadixSelect value={value} options={selectOptions} label={label} triggerClassName={isAlertLevel ? `alert-level-select level-${value}` : ''} onValueChange={next => { onChange(next); const native = document.getElementById(id); native.value = next; native.dispatchEvent(new Event('change', { bubbles: true })); }} /></label>;
}

function AlertReadOnlyField({ label, children, className = '' }) {
  return <div className={`dialog-field alert-readonly-field${className ? ` ${className}` : ''}`}><span>{label}</span><div className="alert-readonly-value">{children || '—'}</div></div>;
}

function formatAlertDateTime(value) {
  if (!value) return '—';
  const [date, time] = value.split('T');
  const formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split('-').reverse().join('/') : date;
  return time ? `${formattedDate} às ${time}` : formattedDate;
}

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour).padStart(2, '0'), label: String(hour).padStart(2, '0') }));
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, minute) => ({ value: String(minute).padStart(2, '0'), label: String(minute).padStart(2, '0') }));
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, month) => ({ value: String(month), label: new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(new Date(2020, month, 1)) }));
const pad2 = value => String(value).padStart(2, '0');

function TimePickerField({ label, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [hour, setHour] = useState('12');
  const [minute, setMinute] = useState('00');
  const shown = value || 'Selecionar horário';
  return (
    <label className="dialog-field">
      <span>{label}</span>
      <Popover.Root open={open} onOpenChange={next => {
        setOpen(next);
        if (next) {
          const [nextHour, nextMinute] = (value || '12:00').split(':');
          setHour(nextHour || '12');
          setMinute(nextMinute || '00');
        }
      }}>
        <Popover.Trigger asChild><button className={`picker-trigger${value ? '' : ' is-placeholder'}`} type="button" aria-label={`${label}: ${shown}`}><Clock3 size={15} /><span>{shown}</span><ChevronDown size={14} /></button></Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="picker-popover time-popover" side="bottom" align="start" sideOffset={7}>
            <div className="picker-title"><Clock3 size={15} /><strong>Definir horário</strong></div>
            <div className="time-selects"><RadixSelect label="Hora" value={hour} options={HOUR_OPTIONS} onValueChange={setHour} /><span>:</span><RadixSelect label="Minuto" value={minute} options={MINUTE_OPTIONS} onValueChange={setMinute} /></div>
            <button className="button button-primary picker-apply" type="button" onClick={() => { onChange(`${hour}:${minute}`); setOpen(false); }}>Aplicar horário</button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </label>
  );
}

function makeDateKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseLocalDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || '');
  if (!match) return null;
  return { date: new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12), hour: match[4], minute: match[5] };
}

function DateTimePickerField({ label, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [hour, setHour] = useState('23');
  const [minute, setMinute] = useState('59');
  const parsed = parseLocalDateTime(value);
  const displayValue = parsed
    ? `${new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(parsed.date)} · ${parsed.hour}:${parsed.minute}`
    : 'Selecionar data e horário';
  const yearOptions = Array.from({ length: 11 }, (_, index) => {
    const year = new Date().getFullYear() - 1 + index;
    return { value: String(year), label: String(year) };
  });
  const changeMonth = offset => setMonth(current => new Date(current.getFullYear(), current.getMonth() + offset, 1));

  return (
    <label className="dialog-field">
      <span>{label}</span>
      <Popover.Root open={open} onOpenChange={next => {
        setOpen(next);
        if (next) {
          const current = parseLocalDateTime(value);
          const date = current?.date || new Date();
          setSelectedDate(date);
          setMonth(new Date(date.getFullYear(), date.getMonth(), 1));
          setHour(current?.hour || '23');
          setMinute(current?.minute || '59');
        }
      }}>
        <Popover.Trigger asChild><button className={`picker-trigger${parsed ? '' : ' is-placeholder'}`} type="button" aria-label={`${label}: ${displayValue}`}><CalendarDays size={15} /><span>{displayValue}</span><ChevronDown size={14} /></button></Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="picker-popover datetime-popover" side="bottom" align="start" sideOffset={7}>
            <div className="calendar-heading">
              <button className="calendar-nav" type="button" aria-label="Mês anterior" onClick={() => changeMonth(-1)}><ChevronLeft size={16} /></button>
              <div className="calendar-month-selects">
                <RadixSelect label="Mês" value={String(month.getMonth())} options={MONTH_OPTIONS} onValueChange={value => setMonth(current => new Date(current.getFullYear(), Number(value), 1))} />
                <RadixSelect label="Ano" value={String(month.getFullYear())} options={yearOptions} onValueChange={value => setMonth(current => new Date(Number(value), current.getMonth(), 1))} />
              </div>
              <button className="calendar-nav" type="button" aria-label="Próximo mês" onClick={() => changeMonth(1)}><ChevronRight size={16} /></button>
            </div>
            <DayPicker
              className="radix-calendar"
              mode="single"
              month={month}
              onMonthChange={setMonth}
              selected={selectedDate}
              onSelect={date => { if (date) setSelectedDate(date); }}
              showOutsideDays
              hideNavigation
              locale={ptBR}
              weekStartsOn={0}
              animate
            />
            <div className="picker-time-row"><span><Clock3 size={14} />Horário final</span><div className="time-selects"><RadixSelect label="Hora final" value={hour} options={HOUR_OPTIONS} onValueChange={setHour} /><b>:</b><RadixSelect label="Minuto final" value={minute} options={MINUTE_OPTIONS} onValueChange={setMinute} /></div></div>
            <div className="picker-footer"><button className="picker-clear" type="button" onClick={() => { onChange(''); setOpen(false); }}>Limpar</button><button className="button button-primary" type="button" onClick={() => { onChange(`${makeDateKey(selectedDate)}T${hour}:${minute}`); setOpen(false); }}>Aplicar</button></div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </label>
  );
}

const CONFETTI_COLORS = ['#33a878', '#287be0', '#f3a83b', '#ed6571', '#7b67d8', '#25afc4'];
const CONFETTI_PARTICLES = Array.from({ length: 38 }, (_, index) => {
  const angle = (index / 38) * Math.PI * 2;
  const distance = 100 + ((index * 37) % 125);
  return { index, x: Math.cos(angle) * distance, y: Math.sin(angle) * distance, color: CONFETTI_COLORS[index % CONFETTI_COLORS.length], rotate: ((index * 97) % 620) - 310 };
});

function AlertSaveCelebration({ phase, updated }) {
  return (
    <div className="alert-celebration" aria-live="polite" role="status">
      <div className="celebration-confetti" aria-hidden="true">
        {CONFETTI_PARTICLES.map(particle => <motion.i key={particle.index} style={{ '--confetti-color': particle.color }} initial={{ x: 0, y: 0, rotate: 0, scale: .2, opacity: 0 }} animate={phase === 'confetti' ? { x: particle.x, y: particle.y + 25, rotate: particle.rotate, scale: [0.2, 1, 0.8], opacity: [0, 1, 0] } : { x: 0, y: 0, rotate: 0, scale: .2, opacity: 0 }} transition={{ duration: .95, delay: (particle.index % 5) * .018, ease: 'easeOut' }} />)}
      </div>
      <AnimatePresence mode="wait" initial={false}>
        {phase === 'siren' || phase === 'confetti' ? (
          <motion.div className="celebration-message" key="siren" initial={{ opacity: 0, scale: .45, y: 16, rotate: -14 }} animate={phase === 'siren' ? { opacity: 1, scale: [1.18, .96, 1], y: 0, rotate: [9, -7, 0] } : { opacity: [1, 1, 0], scale: [1, 1.12, .55], y: [0, -10, -24], rotate: [0, 7, 16] }} exit={{ opacity: 0, scale: .7, y: -14 }} transition={{ duration: phase === 'siren' ? .55 : .82, type: phase === 'siren' ? 'spring' : 'tween', stiffness: 320, damping: 17, ease: 'easeIn' }}>
            <span className="siren-emoji" aria-hidden="true">🚨</span>
            <strong>{updated ? 'Alerta atualizado!' : 'Alerta criado!'}</strong>
            <span>Salvo com sucesso</span>
          </motion.div>
        ) : (
          <motion.div className="celebration-message check-message" key="check" initial={{ opacity: 0, scale: .65, y: 14 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: .9 }} transition={{ type: 'spring', stiffness: 340, damping: 22 }}>
            <span className="success-check-large" aria-hidden="true"><Check size={37} strokeWidth={2.5} /></span>
            <strong>Pronto!</strong>
            <span>A janela será fechada</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AlertDialog() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({});
  const [values, setValues] = useState({ level: 'laranja', category: ALERT_CATEGORIES[0].value, event: ALERT_EVENTS[1], location: '', startValue: '', endDateTime: '', message: '', editing: false, area: '' });
  const [copyDisabled, setCopyDisabled] = useState(true);
  const [saveDisabled, setSaveDisabled] = useState(true);
  const [generated, setGenerated] = useState(false);
  const [celebration, setCelebration] = useState(null);
  const syncFromLegacy = () => {
    setValues({
      level: document.getElementById('alert-level')?.value || 'laranja',
      category: document.getElementById('alert-category')?.value || ALERT_CATEGORIES[0].value,
      event: document.getElementById('alert-event')?.value || ALERT_EVENTS[1],
      location: document.getElementById('alert-location')?.value || '',
      startValue: document.getElementById('alert-start-time')?.value || '',
      endDateTime: document.getElementById('alert-end-time')?.value || '',
      message: document.getElementById('alert-message')?.value || '',
      editing: Boolean(data.editing), viewOnly: Boolean(data.viewOnly), area: data.area || ''
    });
    setCopyDisabled(Boolean(document.getElementById('alert-copy')?.disabled));
    setSaveDisabled(Boolean(document.getElementById('alert-save')?.disabled));
  };
  useEffect(() => {
    const onOpen = event => { setData(event.detail || {}); setGenerated(false); setCelebration(null); setOpen(true); };
    const onMessage = event => setValues(current => ({ ...current, message: event.detail?.message || '' }));
    const onPreviewGenerated = () => setGenerated(true);
    const onPreviewInvalidated = () => { setGenerated(false); setCopyDisabled(true); setSaveDisabled(true); };
    const onSaveSuccess = () => setCelebration('siren');
    window.addEventListener('radar-alert-dialog-open', onOpen);
    window.addEventListener('radar-alert-message-changed', onMessage);
    window.addEventListener('radar-alert-preview-generated', onPreviewGenerated);
    window.addEventListener('radar-alert-preview-invalidated', onPreviewInvalidated);
    window.addEventListener('radar-alert-save-success', onSaveSuccess);
    return () => {
      window.removeEventListener('radar-alert-dialog-open', onOpen);
      window.removeEventListener('radar-alert-message-changed', onMessage);
      window.removeEventListener('radar-alert-preview-generated', onPreviewGenerated);
      window.removeEventListener('radar-alert-preview-invalidated', onPreviewInvalidated);
      window.removeEventListener('radar-alert-save-success', onSaveSuccess);
    };
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    syncFromLegacy();
    const observe = id => {
      const node = document.getElementById(id);
      if (!node) return null;
      const observer = new MutationObserver(syncFromLegacy);
      observer.observe(node, { attributes: true, childList: true, characterData: true, subtree: true });
      return observer;
    };
    const observers = ['alert-save', 'alert-copy', 'alert-copy-status', 'alert-message'].map(observe).filter(Boolean);
    return () => observers.forEach(observer => observer.disconnect());
  }, [open]);
  useEffect(() => {
    if (!celebration) return undefined;
    if (celebration === 'siren') {
      const confettiTimer = window.setTimeout(() => setCelebration('confetti'), 1000);
      return () => window.clearTimeout(confettiTimer);
    }
    if (celebration === 'confetti') {
      const checkTimer = window.setTimeout(() => setCelebration('check'), 1000);
      return () => window.clearTimeout(checkTimer);
    }
    const closeTimer = window.setTimeout(() => {
      setOpen(false);
      window.dispatchEvent(new CustomEvent('radar-alert-dialog-close'));
    }, 1000);
    return () => window.clearTimeout(closeTimer);
  }, [celebration]);
  const updateText = (key, id, value, eventName = 'input') => {
    setValues(current => ({ ...current, [key]: value }));
    const node = document.getElementById(id);
    node.value = value;
    node.dispatchEvent(new Event(eventName, { bubbles: true }));
  };
  return (
    <Dialog.Root open={open} onOpenChange={next => {
      setOpen(next);
      if (!next) window.dispatchEvent(new CustomEvent('radar-alert-dialog-close'));
    }}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="alert-dialog-content">
          {celebration ? (
          <>
          <div className="dialog-heading"><div><span className="eyebrow">ÁREA DE ATENÇÃO</span><Dialog.Title>Alerta salvo</Dialog.Title><Dialog.Description>{values.editing ? 'Alerta atualizado' : 'Alerta criado'} com sucesso.</Dialog.Description></div><Dialog.Close className="icon-button" aria-label="Fechar"><X size={17} /></Dialog.Close></div>
          <div className="alert-celebration-body"><AlertSaveCelebration phase={celebration} updated={Boolean(data.editing)} /></div>
          </>
          ) : (
          <>
          <div className="dialog-heading"><div><span className="eyebrow">ÁREA DE ATENÇÃO</span><Dialog.Title>{values.viewOnly ? 'Visualizar alerta' : values.editing ? 'Editar alerta' : 'Novo alerta'}</Dialog.Title><Dialog.Description>{values.viewOnly ? 'Informações salvas para esta área.' : values.area || 'Configure as informações e gere a mensagem de alerta.'}</Dialog.Description></div><Dialog.Close className="icon-button" aria-label="Fechar"><X size={17} /></Dialog.Close></div>
          {values.viewOnly ? (
          <div className="alert-dialog-form-body alert-view-body">
          <div className="alert-form-grid">
            <AlertReadOnlyField label="Nível do alerta">{ALERT_LEVELS.find(level => level.value === values.level)?.label}</AlertReadOnlyField>
            <AlertReadOnlyField label="Categoria do evento">{values.category}</AlertReadOnlyField>
            <AlertReadOnlyField label="Evento monitorado">{values.event}</AlertReadOnlyField>
            <AlertReadOnlyField label="Município ou região">{values.location}</AlertReadOnlyField>
            <AlertReadOnlyField label="Hora inicial">{values.startValue}</AlertReadOnlyField>
            <AlertReadOnlyField label="Vigência final">{formatAlertDateTime(values.endDateTime)}</AlertReadOnlyField>
          </div>
          <AlertReadOnlyField label="Texto do alerta" className="alert-readonly-message-field">{values.message}</AlertReadOnlyField>
          <LegacyText id="alert-copy-status" className="dialog-status" />
          <div className="button-row dialog-actions"><button className="button button-subtle" type="button" disabled={copyDisabled} onClick={() => document.getElementById('alert-copy')?.click()}><Copy size={14} />Copiar mensagem</button></div>
          </div>
          ) : (
          <div className="alert-dialog-form-body">
          <div className="alert-form-grid">
            <AlertSelect id="alert-level" label="Nível do alerta" value={values.level} options={ALERT_LEVELS} onChange={value => setValues(current => ({ ...current, level: value }))} />
            <AlertSelect id="alert-category" label="Categoria do evento" value={values.category} options={ALERT_CATEGORIES} onChange={value => setValues(current => ({ ...current, category: value }))} />
            <AlertSelect id="alert-event" label="Evento monitorado" value={values.event} options={ALERT_EVENTS.map(item => ({ value: item, label: item }))} onChange={value => setValues(current => ({ ...current, event: value }))} />
            <label className="dialog-field"><span>Município ou região</span><input value={values.location} maxLength={100} onChange={event => updateText('location', 'alert-location', event.target.value)} /></label>
            <TimePickerField label="Hora inicial" value={values.startValue} onChange={value => updateText('startValue', 'alert-start-time', value)} />
            <DateTimePickerField label="Vigência final" value={values.endDateTime} onChange={value => updateText('endDateTime', 'alert-end-time', value)} />
          </div>
          <label className="dialog-field"><span>Texto do alerta</span><textarea id="alert-message-preview" value={values.message} readOnly placeholder="Configure os campos e gere o texto do alerta." /></label>
          <LegacyText id="alert-copy-status" className="dialog-status" />
          <div className="button-row dialog-actions">
            <button className="button button-subtle" type="button" onClick={() => document.getElementById('alert-generate')?.click()}><Waves size={15} />{generated ? 'Gerar texto novamente' : 'Gerar texto'}</button>
            <button className="button button-primary" type="button" disabled={!generated || saveDisabled} onClick={() => document.getElementById('alert-save')?.click()}><Check size={15} />{values.editing ? 'Salvar alterações' : 'Salvar alerta'}</button>
            <button className="button button-subtle" type="button" disabled={copyDisabled} onClick={() => document.getElementById('alert-copy')?.click()}><Copy size={14} />Copiar</button>
          </div>
          </div>
          )}
          </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Header() {
  return (
    <header className="app-header">
      <div className="brand-lockup"><span className="brand-icon"><CloudRain size={18} /></span><div><strong>Radar RS</strong></div></div>
      <div className="header-actions"><Notifications /><a className="icon-button" href="/wiki" aria-label="Abrir documentação" title="Ajuda e documentação"><CircleHelp size={17} /></a><button id="logout-button" className="button button-subtle logout-button" type="button">Sair</button></div>
    </header>
  );
}

function MapCanvas() {
  const [contextLayer, setContextLayer] = useState(null);
  const [contextMenuOpen, setContextMenuOpen] = useState(false);
  const contextLayerRef = useRef(null);
  const zoom = delta => window.dispatchEvent(new CustomEvent('radar-map-zoom', { detail: { delta } }));
  useEffect(() => {
    const onContextTarget = event => {
      const layer = event.detail?.layer || null;
      if (contextLayerRef.current && contextLayerRef.current !== layer) {
        window.dispatchEvent(new CustomEvent('radar-kml-context-state', { detail: { layer: contextLayerRef.current, active: false } }));
      }
      contextLayerRef.current = layer;
      setContextLayer(layer);
    };
    window.addEventListener('radar-kml-context-target', onContextTarget);
    return () => window.removeEventListener('radar-kml-context-target', onContextTarget);
  }, []);
  const selectContextAction = action => {
    if (!contextLayer) return;
    window.dispatchEvent(new CustomEvent('radar-kml-context-action', { detail: { action, layer: contextLayer } }));
  };
  const setContextLayerActive = (layer, active) => {
    if (layer) window.dispatchEvent(new CustomEvent('radar-kml-context-state', { detail: { layer, active } }));
  };
  return <><ContextMenu.Root open={contextMenuOpen} onOpenChange={open => {
    if (open) {
      if (contextLayerRef.current) {
        setContextLayerActive(contextLayerRef.current, true);
        setContextMenuOpen(true);
      }
    } else {
      setContextLayerActive(contextLayerRef.current, false);
      setContextMenuOpen(false);
      contextLayerRef.current = null;
      setContextLayer(null);
    }
  }}>
    <ContextMenu.Trigger asChild><div id="map" className="map-canvas" aria-label="Mapa com as camadas georreferenciadas dos radares" /></ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Content className="kml-context-menu-content" collisionPadding={8}>
        {contextLayer?.kmlAlert ? <>
          <ContextMenu.Item className="kml-context-menu-item" onSelect={() => selectContextAction('view-alert')}><Eye size={16} /><span>Ver alerta</span></ContextMenu.Item>
          <ContextMenu.Item className="kml-context-menu-item" onSelect={() => selectContextAction('edit-alert')}><Pencil size={16} /><span>Editar alerta</span></ContextMenu.Item>
          <ContextMenu.Separator className="kml-context-menu-separator" />
        </> : <ContextMenu.Item className="kml-context-menu-item" onSelect={() => selectContextAction('create-alert')}><Bell size={16} /><span>Criar alerta</span></ContextMenu.Item>}
        <ContextMenu.Item className="kml-context-menu-item" onSelect={() => selectContextAction('download-kml')}><Download size={16} /><span>Baixar KML</span></ContextMenu.Item>
        <ContextMenu.Item className="kml-context-menu-item" onSelect={() => selectContextAction('edit-polygon')}><Pencil size={16} /><span>Editar polígono</span></ContextMenu.Item>
        <ContextMenu.Separator className="kml-context-menu-separator" />
        <ContextMenu.Item className="kml-context-menu-item is-destructive" onSelect={() => selectContextAction('delete-area')}><Trash2 size={16} /><span>Excluir área</span></ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Portal>
  </ContextMenu.Root><div className="map-zoom-controls"><IconButton label="Aproximar mapa" onClick={() => zoom(1)}><Plus size={16} /></IconButton><IconButton label="Afastar mapa" onClick={() => zoom(-1)}><Minus size={16} /></IconButton></div><aside className="map-legend"><span className="legend-kicker">REFLETIVIDADE</span><div className="legend-scale" /><div className="legend-ticks"><span>60+</span><span>40</span><span>20</span><span>0 dBZ</span></div></aside><div className="map-attribution">© OpenStreetMap contributors</div></>;
}

function Dashboard() {
  const [sourceOptions, setSourceOptions] = useState({ chapeco: [], poa: [] });
  const [sourceSelection, setSourceSelection] = useState({ chapeco: 'auto:chapeco', poa: 'auto:poa' });
  const [sourceVisibility, setSourceVisibility] = useState({ chapeco: true, poa: true });
  const [loops, setLoops] = useState({ chapeco: false, poa: false });
  useEffect(() => {
    const options = event => {
      const { source, items, selected } = event.detail || {};
      if (!source) return;
      setSourceOptions(current => ({ ...current, [source]: items || [] }));
      if (selected) setSourceSelection(current => ({ ...current, [source]: selected }));
    };
    const loop = event => setLoops(current => ({ ...current, [event.detail.source]: Boolean(event.detail.looping) }));
    window.addEventListener('radar-source-options', options);
    window.addEventListener('radar-loop-state', loop);
    return () => { window.removeEventListener('radar-source-options', options); window.removeEventListener('radar-loop-state', loop); };
  }, []);
  const setSource = (source, key, value) => {
    if (key === 'visible') {
      setSourceVisibility(current => ({ ...current, [source]: value }));
      const input = document.getElementById(source === 'chapeco' ? 'show-chapeco' : 'show-poa');
      input.checked = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (key === 'file') {
      setSourceSelection(current => ({ ...current, [source]: value }));
      const select = document.getElementById(source === 'chapeco' ? 'file-chapeco' : 'file-poa');
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    } else document.getElementById(source === 'chapeco' ? 'loop-chapeco' : 'loop-poa')?.click();
  };
  return (
    <div className="dashboard-shell">
      <Header />
      <main className="dashboard-main">
        <aside className="control-dock" aria-label="Controles do mapa e dos radares">
          <div className="dock-scroll">
            <section className="section-block radar-stations">
              <div className="section-title-row"><div><span className="eyebrow">REDE DE OBSERVAÇÃO</span><h1>Estações de radar</h1></div><span className="region-tag"><Waves size={12} />RS</span></div>
              <RadarControls sourceOptions={sourceOptions} sourceSelection={sourceSelection} sourceVisibility={sourceVisibility} loops={loops} onVisible={(source, value) => setSource(source, 'visible', value)} onSelect={(source, value) => setSource(source, 'file', value)} onLoop={source => setSource(source, 'loop')} />
              <StateOpacityControl />
            </section>
            <KmlAreas />
            <section className="menu-card-section system-section">
              <Accordion.Root type="single" collapsible className="menu-card-accordion">
                <Accordion.Item value="system" className="source-card menu-accordion-item">
                  <Accordion.Header className="source-accordion-header menu-accordion-header">
                    <Accordion.Trigger className="source-accordion-trigger">
                      <span className="source-mark"><Radio size={15} /></span>
                      <span className="source-heading"><strong>Estado do sistema</strong><span>Serviços e ingestão</span></span>
                      <ChevronDown className="source-accordion-chevron" size={16} aria-hidden="true" />
                    </Accordion.Trigger>
                  </Accordion.Header>
                  <Accordion.Content forceMount className="source-accordion-content menu-accordion-content">
                    <div className="system-status-content"><div className="status-heading"><span className="status-dot" /><strong>{'Servi\u00e7os'}</strong></div><LegacyText id="status" fallback={'Buscando volumes recentes dos radares\u2026'} /><LegacyText id="ingest-status" fallback={'Conectando \u00e0s fontes de dados\u2026'} /></div>
                  </Accordion.Content>
                </Accordion.Item>
              </Accordion.Root>
            </section>
          </div>
          <footer className="dock-footer"><Layers3 size={14} /><span>Visualizador de radar</span><span>·</span><span>CMDEC</span></footer>
        </aside>
        <section className="map-stage" aria-label="Visualização geográfica"><MapCanvas /></section>
      </main>
      <LegacyBridge />
      <AlertDialog />
    </div>
  );
}

function LoginApp() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [disabled, setDisabled] = useState(false);
  useEffect(() => {
    fetch('/api/auth/session', { cache: 'no-store' }).then(response => response.json()).then(session => {
      if (session.authenticated) location.replace('/');
      else if (!session.configured) { setMessage('A autenticação ainda não foi configurada para este servidor.'); setDisabled(true); }
    }).catch(() => setMessage('Não foi possível conectar ao servidor. Tente novamente.'));
  }, []);
  async function submit(event) {
    event.preventDefault(); setDisabled(true); setMessage('');
    try {
      const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Não foi possível entrar (HTTP ${response.status}).`);
      location.replace('/');
    } catch (error) { setMessage(error.message); setDisabled(false); }
  }
  return <main className="login-page"><motion.section className="login-card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 320, damping: 30 }}><div className="login-brand"><CloudRain size={22} /></div><span className="eyebrow">CENTRO DE MONITORAMENTO</span><h1>Acesso CMDEC</h1><p className="login-subtitle">Entre para acessar a rede de monitoramento.</p><form onSubmit={submit}><label className="dialog-field"><span>Usuário</span><input autoComplete="username" required value={username} onChange={event => setUsername(event.target.value)} /></label><label className="dialog-field"><span>Senha</span><input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} /></label><button className="button button-primary login-submit" type="submit" disabled={disabled}>{disabled ? 'Aguarde…' : 'Entrar'}</button></form><p className="login-message" role="status">{message}</p></motion.section></main>;
}

function App() {
  return location.pathname === '/login' || location.pathname === '/login.html' ? <LoginApp /> : <Dashboard />;
}

createRoot(document.getElementById('root')).render(<AnimateUIProvider checkAnimation="pop"><App /></AnimateUIProvider>);
