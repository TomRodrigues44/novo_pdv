import DeliveryCancellation from '@/components/DeliveryCancellation';
import DeliveryPersistentTest from '@/components/DeliveryPersistentTest';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Bike, Bell, BellOff, CheckCircle2, ChefHat, Clock3, MapPin, Phone, Printer, RefreshCw, Search, ShoppingBag, AlertTriangle, PackageCheck, Volume2, Settings2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDelivery, type DeliveryOrder, type OrderStatus } from '@/hooks/use-delivery';
import { useAuth } from '@/contexts/AuthContext';
import DeliveryMotoboyAssignment from '@/components/DeliveryMotoboyAssignment';
import DeliverySettlementPreview from '@/components/DeliverySettlementPreview';
import DeliveryDocumentTest from '@/components/DeliveryDocumentTest';
type DisplayStage = OrderStatus | 'awaiting_settlement';
const stage = (o: DeliveryOrder): DisplayStage => o.order_status === 'delivered' && !o.finance_test_sale_id ? 'awaiting_settlement' : o.order_status;
import DeliveryIntegrationTest from '@/components/DeliveryIntegrationTest';
import DeliveryDailySummary from '@/components/DeliveryDailySummary';
import DeliveryCatalogCheck from '@/components/DeliveryCatalogCheck';
import { toast } from 'sonner';

const STATUS: Record<DisplayStage, string> = {
  received: 'Novo pedido', preparing: 'Em preparação', ready: 'Pronto',
  out_for_delivery: 'Em entrega', awaiting_settlement: 'Aguardando acerto', delivered: 'Venda de teste', cancelled: 'Cancelado',
};
const NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  received: 'preparing', preparing: 'ready', ready: 'out_for_delivery', out_for_delivery: 'delivered',
};
const ACTION: Partial<Record<OrderStatus, string>> = {
  received: 'Iniciar preparação', preparing: 'Marcar como pronto', ready: 'Saiu para entrega', out_for_delivery: 'Confirmar entrega',
};
// Uma única paleta por etapa: filtro, comanda, indicador e ação.
const STAGE_THEME: Record<DisplayStage, {
  card: string; header: string; footer: string; badge: string;
  button: string; metric: string; accent: string; ring: string;
}> = {
  received: {
    card: 'bg-amber-50 border-amber-300',
    header: 'bg-amber-100 border-amber-200',
    footer: 'bg-amber-100/80 border-amber-200',
    badge: 'bg-amber-200 text-amber-950',
    button: 'bg-amber-300 hover:bg-amber-400 text-amber-950',
    metric: 'bg-amber-100 border-amber-300 hover:bg-amber-200',
    accent: 'text-amber-800', ring: 'ring-amber-500 border-amber-500',
  },
  preparing: {
    card: 'bg-orange-50 border-orange-300',
    header: 'bg-orange-100 border-orange-200',
    footer: 'bg-orange-100/80 border-orange-200',
    badge: 'bg-orange-200 text-orange-950',
    button: 'bg-orange-700 hover:bg-orange-800 text-white',
    metric: 'bg-orange-100 border-orange-300 hover:bg-orange-200',
    accent: 'text-orange-800', ring: 'ring-orange-500 border-orange-500',
  },
  ready: {
    card: 'bg-violet-50 border-violet-300',
    header: 'bg-violet-100 border-violet-200',
    footer: 'bg-violet-100/80 border-violet-200',
    badge: 'bg-violet-200 text-violet-950',
    button: 'bg-violet-300 hover:bg-violet-400 text-violet-950',
    metric: 'bg-violet-100 border-violet-300 hover:bg-violet-200',
    accent: 'text-violet-800', ring: 'ring-violet-500 border-violet-500',
  },
  out_for_delivery: {
    card: 'bg-blue-50 border-blue-300',
    header: 'bg-blue-100 border-blue-200',
    footer: 'bg-blue-100/80 border-blue-200',
    badge: 'bg-blue-200 text-blue-950',
    button: 'bg-blue-300 hover:bg-blue-400 text-blue-950',
    metric: 'bg-blue-100 border-blue-300 hover:bg-blue-200',
    accent: 'text-blue-800', ring: 'ring-blue-500 border-blue-500',
  },
  awaiting_settlement: {
    card: 'bg-pink-50 border-pink-300', header: 'bg-pink-100 border-pink-200', footer: 'bg-pink-100/80 border-pink-200', badge: 'bg-pink-200 text-pink-950', button: 'bg-pink-600 text-white', metric: 'bg-pink-100 border-pink-300 hover:bg-pink-200', accent: 'text-pink-800', ring: 'ring-pink-500 border-pink-500',
  },
  delivered: {
    card: 'bg-green-50 border-green-300',
    header: 'bg-green-100 border-green-200',
    footer: 'bg-green-100/80 border-green-200',
    badge: 'bg-green-200 text-green-950',
    button: 'bg-green-300 text-green-950',
    metric: 'bg-green-100 border-green-300 hover:bg-green-200',
    accent: 'text-green-800', ring: 'ring-green-500 border-green-500',
  },
  cancelled: {
    card: 'bg-stone-100 border-stone-300',
    header: 'bg-stone-200 border-stone-300',
    footer: 'bg-stone-200/80 border-stone-300',
    badge: 'bg-stone-300 text-stone-900',
    button: 'bg-stone-300 text-stone-900',
    metric: 'bg-stone-200 border-stone-300',
    accent: 'text-stone-700', ring: 'ring-stone-500 border-stone-500',
  },
};
// Três melodias originais sintetizadas localmente, sem chamadas externas.
type BuiltinSound = 'premium' | 'attention' | 'arrival';
type AlertSound = BuiltinSound | 'custom';
const SOUND_OPTIONS: { value: BuiltinSound; label: string }[] = [
  { value: 'premium', label: 'Empório Premium' },
  { value: 'attention', label: 'Atenção reforçada' },
  { value: 'arrival', label: 'Novo pedido musical' },
];
const SOUND_STORAGE = 'emporio.delivery.alert.v1';
function savedSoundSettings(): { preset: BuiltinSound; volume: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(SOUND_STORAGE) || '{}');
    const preset = SOUND_OPTIONS.some(o => o.value === raw.preset) ? raw.preset as BuiltinSound : 'premium';
    const volume = typeof raw.volume === 'number' && Number.isFinite(raw.volume) ? Math.max(0, Math.min(100, raw.volume)) : 75;
    return { preset, volume };
  } catch { return { preset: 'premium', volume: 75 }; }
}
type JingleNote = { at: number; hz: number; length: number; strength: number };

function createJingle(ctx: AudioContext, preset: BuiltinSound): AudioBuffer {
  const notes: JingleNote[] = [];
  const note = (at: number, hz: number, length = 0.38, strength = 1) => notes.push({ at, hz, length, strength });
  const chord = (at: number, hz: number[], length: number, strength = 0.58) => hz.forEach(f => note(at, f, length, strength));
  if (preset === 'premium') {
    note(0.04, 523.25, 0.31); note(0.25, 659.25, 0.32); note(0.48, 783.99, 0.53);
    chord(0.49, [261.63, 392], 0.48, 0.56);
    note(1.08, 659.25, 0.3); note(1.32, 783.99, 0.32); note(1.56, 1046.5, 0.48);
    chord(1.57, [329.63, 523.25], 0.48);
    chord(2.10, [261.63, 523.25, 659.25, 783.99], 0.78, 0.52);
  } else if (preset === 'attention') {
    note(0.03, 698.46, 0.32); note(0.35, 880, 0.37); chord(0.35, [349.23, 523.25], 0.34);
    note(0.86, 698.46, 0.31); note(1.18, 880, 0.38); chord(1.18, [349.23, 523.25], 0.37);
    note(1.74, 783.99, 0.32); note(2.04, 1046.5, 0.65);
    chord(2.05, [261.63, 523.25, 659.25], 0.83, 0.62);
  } else {
    note(0.03, 392, 0.34); note(0.26, 587.33, 0.32); note(0.49, 739.99, 0.36);
    chord(0.75, [293.66, 440, 880], 0.48, 0.68);
    note(1.35, 493.88, 0.30); note(1.57, 659.25, 0.32); note(1.79, 880, 0.40);
    chord(2.13, [293.66, 587.33, 739.99, 880], 0.75, 0.52);
  }
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.round(rate * 3), rate);
  const samples = buffer.getChannelData(0);
  for (const n of notes) {
    const start = Math.round(n.at * rate);
    const count = Math.min(Math.round(n.length * rate), samples.length - start);
    for (let i = 0; i < count; i++) {
      const t = i / rate;
      const envelope = Math.min(1, t / 0.012) * Math.min(1, (n.length - t) / 0.055) * Math.exp(-1.6 * t / n.length);
      const w = 2 * Math.PI * n.hz * t;
      // Timbre de sinos com harmônicos e ataque suave, mais presente que um bip senoidal.
      samples[start + i] += n.strength * envelope * (Math.sin(w) + 0.30 * Math.sin(2 * w) + 0.13 * Math.sin(3 * w)) / 1.43;
    }
  }
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const scale = peak > 0 ? 0.86 / peak : 1;
  for (let i = 0; i < samples.length; i++) samples[i] *= scale;
  return buffer;
}

const PRINT: Record<string, string> = {
  pending: 'Na fila', processing: 'Processando', submitted: 'Enviada ao spooler',
  failed: 'Falha na impressão', uncertain: 'Impressão a conferir',
};
const PAYMENT: Record<string, string> = { cash: 'Dinheiro', pix: 'Pix', card_on_delivery: 'Cartão na entrega', credit: 'Crédito', debit: 'Débito' };
const PAY_STATUS: Record<string, string> = { pending: 'Pendente', paid: 'Pago', refunded: 'Estornado' };
const brl = (value: string | number) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const date = (value: string) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Boa_Vista', dateStyle: 'short', timeStyle: 'short' });
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const numeral = (s: string) => s.replace(/\D/g, '');
const active = (s: DisplayStage) => s !== 'delivered' && s !== 'cancelled';

function OrderCard({ order: o, busy, enabled, onAdvance, onDocument }: { order: DeliveryOrder; busy: boolean; enabled: boolean; onAdvance: (o: DeliveryOrder) => void; onDocument:(id:string)=>void }) {
  const [confirming,setConfirming] = useState(false);
  const theme = STAGE_THEME[stage(o)];
  return <article className={'border rounded-2xl shadow-sm overflow-hidden flex flex-col transition-colors duration-300 ' + theme.card}>
    <div className={'p-5 border-b flex items-start justify-between gap-3 transition-colors ' + theme.header}>
      <div><div className="flex items-center flex-wrap gap-2"><h2 className="text-3xl font-bold tabular-nums">#{o.order_number}</h2><span className={'text-xs px-2.5 py-1 rounded-full font-semibold ' + theme.badge}>{STATUS[stage(o)]}</span></div>
        <p className="text-xs text-stone-500 mt-1">{date(o.source_created_at)}</p></div>
      <span className="font-bold text-xl whitespace-nowrap">{brl(o.total)}</span>
    </div>
    <div className="p-5 space-y-4 flex-1 bg-white/40">
      <section className="space-y-2">
        <h3 className="font-semibold text-stone-900 break-words">{o.customer_name}</h3>
        <p className="flex gap-2 text-sm text-stone-700"><Phone className="w-4 h-4 shrink-0 mt-0.5"/>{o.customer_phone}</p>
        <div className="flex gap-2 text-sm text-stone-700"><MapPin className="w-4 h-4 shrink-0 mt-0.5"/><div className="break-words min-w-0">{o.street}, nº {o.address_number} — {o.neighborhood}{o.cep && <div>CEP: {o.cep}</div>}{o.complement && <div>Complemento: {o.complement}</div>}{o.reference_point && <div>Referência: {o.reference_point}</div>}</div></div>
      </section>
      <section className="border-t border-stone-100 pt-3">
        <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wide mb-3">Itens</h3>
        <ul className="space-y-3">{o.items.map(i => <li key={i.id}>
          <div className="flex justify-between gap-2 text-sm font-medium"><span>{i.quantity}× {i.product_name}</span><span className="shrink-0">{brl(Number(i.unit_price)*i.quantity)}</span></div>
          {!!i.flavors?.length && <p className="text-xs text-stone-500 mt-1 pl-4">{i.flavors.join(' · ')}</p>}
        </li>)}</ul>
      </section>
      {o.notes && <div className="rounded-lg p-3 bg-amber-50 text-sm text-amber-900 break-words"><strong>Observações:</strong> {o.notes}</div>}
      <section className="text-sm space-y-2 border-t border-stone-100 pt-3">
        <div className="flex justify-between gap-2"><span className="text-stone-500">Subtotal</span><span>{brl(o.subtotal)}</span></div>
        <div className="flex justify-between gap-2"><span className="text-stone-500">Entrega · {o.neighborhood}</span><span>{brl(o.delivery_fee)}</span></div>
        <div className="flex justify-between gap-2 font-bold"><span>Total</span><span>{brl(o.total)}</span></div>
        <div className="flex justify-between gap-2 flex-wrap"><span>Solicitado: {PAYMENT[o.payment_method] ?? o.payment_method}</span><span className={'rounded-full px-2 py-0.5 text-xs font-medium ' + (o.payment_status === 'paid' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-900')}>Pagamento na origem · {PAY_STATUS[o.payment_status] ?? o.payment_status}</span></div>
        {o.cash_change_for != null && <div className="flex justify-between gap-2 text-stone-600"><span>Troco para {brl(o.cash_change_for)}</span><span>{brl(Number(o.cash_change_for)-Number(o.total))}</span></div>}
      </section>
    </div>
    <div className="px-5 pb-4"><DeliveryMotoboyAssignment order={o} disabled={busy || !enabled || confirming || o.order_status === 'cancelled'}/></div>
    <div className={'border-t p-4 space-y-3 transition-colors ' + theme.footer}>
      <div className="flex items-center gap-2 text-xs text-stone-600"><Printer className="w-4 h-4"/>{o.print_status === 'blocked' ? 'Impressão bloqueada' : o.print_status ? PRINT[o.print_status] ?? o.print_status : 'Sem tarefa de impressão'}{o.print_attempts != null && <span>· {o.print_attempts} tentativa(s)</span>}</div>
      {NEXT[o.order_status] && <Button className={'w-full font-semibold transition-colors ' + theme.button} disabled={busy || confirming || !enabled || (o.order_status === 'ready' && !o.motoboy_id)} onClick={() => onAdvance(o)}>{ACTION[o.order_status]}</Button>}
      <DeliveryCancellation order={o} disabled={busy || !enabled} onConfirming={setConfirming}/>
      {o.order_status === 'delivered' && <DeliverySettlementPreview order={o} disabled={busy || !enabled} onDocument={onDocument}/>}
    </div>
  </article>;
}

export default function Delivery() {
  const { user } = useAuth();
  const { query, mutation } = useDelivery();
  const [filter, setFilter] = useState<DisplayStage | 'active' | 'all'>('active');
  const [documentOrder,setDocumentOrder]=useState<string|null>(null);
  const [search, setSearch] = useState('');
  const [sound, setSound] = useState(false);
  const [initialSound] = useState(savedSoundSettings);
  const [preset, setPreset] = useState<AlertSound>(initialSound.preset);
  const [volume, setVolume] = useState(initialSound.volume);
  const [showSoundSettings, setShowSoundSettings] = useState(false);
  const [custom, setCustom] = useState<{ name: string; buffer: AudioBuffer } | null>(null);
  const [clipStart, setClipStart] = useState(0);
  const [clipLength, setClipLength] = useState(3);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const seen = useRef<Set<string> | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const playing = useRef<AudioBufferSourceNode | null>(null);
  const jingles = useRef<Partial<Record<BuiltinSound, AudioBuffer>>>({});

  useEffect(() => {
    try {
      const previous = savedSoundSettings();
      localStorage.setItem(SOUND_STORAGE, JSON.stringify({ preset: preset === 'custom' ? previous.preset : preset, volume }));
    } catch { /* Preferências são opcionais. */ }
  }, [preset, volume]);

  async function ensureAudio() {
    audio.current ??= new AudioContext();
    const ctx = audio.current;
    await ctx.resume();
    if (ctx.state !== 'running') throw new Error('Audio indisponível');
    return ctx;
  }
  function stopAlert() {
    const current = playing.current;
    playing.current = null;
    if (current) {
      try { current.stop(); } catch { /* Já terminou. */ }
    }
  }
  function playAlert() {
    const ctx = audio.current;
    if (!ctx || ctx.state !== 'running') return;
    const selected: BuiltinSound = preset === 'custom' ? 'premium' : preset;
    const buffer = preset === 'custom' && custom ? custom.buffer : (jingles.current[selected] ??= createJingle(ctx, selected));
    const isCustom = preset === 'custom' && custom !== null;
    const duration = isCustom ? Math.min(clipLength, buffer.duration) : 3;
    const offset = isCustom ? Math.max(0, Math.min(clipStart, buffer.duration - duration)) : 0;
    stopAlert();
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    const level = volume / 100 * 0.85;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.025);
    gain.gain.setValueAtTime(level, now + duration - 0.10);
    gain.gain.linearRampToValueAtTime(0, now + duration);
    source.onended = () => {
      if (playing.current === source) playing.current = null;
      source.disconnect(); gain.disconnect();
    };
    playing.current = source;
    source.start(now, offset, duration);
  }
  async function previewSound() {
    try { await ensureAudio(); playAlert(); }
    catch { toast.error('Não foi possível reproduzir o alerta. Confira o áudio do navegador.'); }
  }
  async function toggleSound() {
    if (sound) { setSound(false); stopAlert(); return; }
    try {
      await ensureAudio();
      setSound(true);
      playAlert();
    } catch { toast.error('Não foi possível ativar o áudio neste navegador.'); }
  }
  async function loadCustomAudio(file: File | undefined) {
    if (!file || loadingAudio) return;
    if (file.size > 20 * 1024 * 1024) { toast.error('Escolha um áudio de até 20 MB.'); return; }
    setLoadingAudio(true);
    try {
      const ctx = await ensureAudio();
      const data = await file.arrayBuffer();
      const buffer = await ctx.decodeAudioData(data);
      if (buffer.duration < 2) { toast.error('O áudio precisa ter ao menos 2 segundos.'); return; }
      stopAlert();
      setCustom({ name: file.name, buffer });
      setClipStart(0);
      setClipLength(buffer.duration >= 3 ? 3 : 2);
      setPreset('custom');
      toast.success('Áudio local carregado. Escolha o trecho e clique em Testar som.');
    } catch { toast.error('Não foi possível ler este áudio. Tente um MP3 ou WAV.'); }
    finally { setLoadingAudio(false); }
  }
  useEffect(() => () => {
    stopAlert();
    void audio.current?.close().catch(() => {});
    audio.current = null;
    jingles.current = {};
  }, []);
  useEffect(() => {
    if (!query.data) return;
    const orders = query.data.orders;
    if (seen.current === null) { seen.current = new Set(orders.map(o => o.id)); return; }
    const fresh = orders.filter(o => o.order_status === 'received' && !seen.current!.has(o.id));
    orders.forEach(o => seen.current!.add(o.id));
    if (fresh.length) {
      toast.success(fresh.length === 1 ? 'Novo pedido #' + fresh[0].order_number : fresh.length + ' novos pedidos!');
      if (sound) playAlert();
    }
  }, [query.data, sound]);
  const denied = query.isError && [401, 403, 404].includes((query.error as Error & { status?: number }).status ?? 0);
  const orders = denied ? [] : query.data?.orders ?? [];
  const chosenDocumentOrder=orders.find(o=>o.id===documentOrder && o.finance_test_sale_id);
  const visible = orders.filter(o => {
    const matches = filter === 'all' || (filter === 'active' ? active(stage(o)) : stage(o) === filter);
    const q = normalize(search.trim()); const digits = numeral(search);
    return matches && (!q || normalize(o.customer_name + ' ' + o.neighborhood + ' #' + o.order_number + ' ' + o.customer_phone).includes(q) ||
      (!!digits && /^[\d\s()+.-]+$/.test(search) && numeral(o.customer_phone).includes(digits)));
  });
  const count = (s: DisplayStage) => orders.filter(o => stage(o) === s).length;
  const advance = (o: DeliveryOrder) => {
    const next = NEXT[o.order_status];
    if (!next || query.isError) return;
    mutation.mutate({ id: o.id, expected: o.order_status, next }, {
      onSuccess: () => toast.success('Pedido #' + o.order_number + ' atualizado.'),
      onError: e => toast.error(e.message),
    });
  };
  const metrics = [
    { icon: ShoppingBag, label: 'Novos', value: count('received'), filter: 'received' },
    { icon: ChefHat, label: 'Preparação', value: count('preparing'), filter: 'preparing' },
    { icon: PackageCheck, label: 'Prontos', value: count('ready'), filter: 'ready' },
    { icon: Bike, label: 'Em entrega', value: count('out_for_delivery'), filter: 'out_for_delivery' },
    { icon: Clock3, label: 'Aguardando acerto', value: count('awaiting_settlement'), filter: 'awaiting_settlement' },
    { icon: CheckCircle2, label: 'Vendas de teste', value: count('delivered'), filter: 'delivered' },
  ] as const;
  return <main className="min-h-screen bg-stone-100 text-stone-900">
    <header className="bg-stone-950 text-white">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4"><Link to="/" className="p-2 rounded-lg bg-white/10 hover:bg-white/20" aria-label="Voltar ao PDV"><ArrowLeft className="w-5 h-5"/></Link><div className="rounded-xl bg-orange-600 p-3 hidden sm:block"><Bike className="w-7 h-7"/></div>
          <div><h1 className="text-xl sm:text-2xl font-bold">Central de Delivery</h1><p className="text-stone-400 text-sm">Empório das Coxinhas · Loja 1 — Aparecida</p></div></div>
        <div className="flex items-center gap-3 flex-wrap"><span className="text-xs bg-amber-300/15 text-amber-200 rounded-full px-3 py-1.5">Ambiente de testes</span><span className="text-sm text-stone-300">{user?.name}</span><Button variant="outline" className="bg-white/10 border-white/20 text-white hover:bg-white/20 hover:text-white" onClick={toggleSound}>{sound ? <Bell className="w-4 h-4 mr-2"/> : <BellOff className="w-4 h-4 mr-2"/>}{sound ? 'Som ativo' : 'Ativar som'}</Button><Button variant="outline" className="bg-white/10 border-white/20 text-white hover:bg-white/20 hover:text-white" aria-expanded={showSoundSettings} onClick={() => setShowSoundSettings(v => !v)}><Settings2 className="w-4 h-4 mr-2"/>Configurar som</Button></div>
      </div>
    </header>
    <div className="max-w-[1600px] mx-auto px-4 sm:px-8 py-6 space-y-5">
      {showSoundSettings && <section className="rounded-xl border border-stone-200 bg-white p-4 space-y-4" aria-label="Configuração do alerta sonoro">
        <div className="flex items-center gap-2"><Volume2 className="w-5 h-5 text-orange-700"/><h2 className="font-semibold">Alerta de novo pedido</h2></div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <label className="space-y-1 text-sm font-medium">Melodia
            <select className="block w-full rounded-lg border border-stone-300 p-2.5 bg-white" value={preset} onChange={e => { stopAlert(); setPreset(e.target.value as AlertSound); }}>
              {SOUND_OPTIONS.map(item => <option key={item.value} value={item.value}>{item.label} · 3s</option>)}
              {custom && <option value="custom">Meu áudio · {custom.name}</option>}
            </select>
          </label>
          <label className="space-y-1 text-sm font-medium"><span className="flex justify-between">Volume <span>{Math.round(volume)}%</span></span>
            <input className="block w-full h-10 accent-orange-600" type="range" min={0} max={100} step={5} value={volume} onChange={e => setVolume(Number(e.target.value))}/>
          </label>
          <Button type="button" onClick={previewSound} className="bg-orange-700 hover:bg-orange-800 text-white"><Play className="w-4 h-4 mr-2"/>Testar som</Button>
        </div>
        <div className="border-t border-stone-100 pt-3 space-y-3">
          <label className="text-sm font-medium block">Usar meu próprio áudio (MP3 ou WAV)
            <input type="file" accept="audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="block w-full mt-2 text-sm file:mr-3 file:px-3 file:py-2 file:rounded-md file:border-0 file:bg-stone-100 file:text-stone-800 cursor-pointer" disabled={loadingAudio} onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void loadCustomAudio(file); }}/>
          </label>
          {loadingAudio && <p role="status" className="text-sm text-stone-600">Carregando áudio...</p>}
          {preset === 'custom' && custom && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm font-medium">Início do trecho (segundos)
              <input type="number" min={0} max={Math.max(0, custom.buffer.duration - clipLength).toFixed(2)} step={0.1} className="block rounded-lg p-2 border border-stone-300 w-full mt-1" value={clipStart} onChange={e => setClipStart(Math.max(0, Math.min(Number(e.target.value) || 0, custom.buffer.duration - clipLength)))}/>
            </label>
            <label className="text-sm font-medium">Duração do alerta
              <select className="block rounded-lg p-2 border border-stone-300 w-full mt-1 bg-white" value={clipLength} onChange={e => { const length = Number(e.target.value); setClipLength(length); setClipStart(v => Math.max(0, Math.min(v, custom.buffer.duration - length))); }}>
                {[2, 3, 4].filter(n => n <= custom.buffer.duration).map(n => <option key={n} value={n}>{n} segundos</option>)}
              </select>
            </label>
          </div>}
          <p className="text-xs text-stone-500">O áudio próprio é lido apenas no navegador e precisa ser selecionado novamente após recarregar. Use arquivos que você tenha autorização para reproduzir.</p>
        </div>
      </section>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-3"><span className={'flex items-center gap-2 font-medium ' + (query.isError ? 'text-red-700' : query.data ? 'text-green-700' : 'text-stone-500')}><span className="h-2.5 w-2.5 rounded-full bg-current"/>{query.isError ? 'Conexão local indisponível' : query.data ? 'Banco local conectado' : 'Conectando...'}</span>{query.data && <span className="text-stone-500 flex items-center gap-1"><Clock3 className="w-4 h-4"/> Última leitura: {date(query.data.checked_at)}</span>}</div>
        <span className="text-stone-600 flex items-center gap-2"><Printer className="w-4 h-4"/> Impressão física não ativada</span>
      </div>
      {query.isError && <div role="alert" className="p-4 border border-red-200 bg-red-50 text-red-800 rounded-xl flex gap-2"><AlertTriangle className="w-5 h-5 shrink-0"/><div>{query.error.message}{query.data && !denied && <p className="text-sm mt-1">Exibindo a última leitura disponível; alterações bloqueadas até a reconexão.</p>}</div></div>}
      <DeliveryDailySummary />
      <DeliveryCatalogCheck />
      {import.meta.env.DEV && import.meta.env.VITE_EMPORIO_DELIVERY_DEV === '1' &&
        (user?.role === 'admin' || user?.role === 'manager') && <><DeliveryPersistentTest /><DeliveryIntegrationTest /></>}
      <section className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">{metrics.map(m => {
        const theme = STAGE_THEME[m.filter];
        return <button type="button" key={m.filter} aria-pressed={filter === m.filter} onClick={() => setFilter(m.filter)} className={'text-left rounded-xl border p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 ' + theme.metric + ' ' + (filter === m.filter ? 'ring-2 ' + theme.ring : '')}>
          <div className="flex items-center justify-between gap-2"><span className={'text-sm font-semibold ' + theme.accent}>{m.label}</span><m.icon className={'w-5 h-5 ' + theme.accent}/></div><p className={'text-3xl font-bold mt-2 tabular-nums ' + theme.accent}>{query.data && !denied ? m.value : '—'}</p>
        </button>;
      })}</section>
      <section className="bg-white border border-stone-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
        <label className="relative flex-1 min-w-[200px]"><Search className="absolute left-3 top-3 w-4 h-4 text-stone-400"/><input aria-label="Buscar pedido" className="w-full border border-stone-200 rounded-lg pl-9 pr-3 py-2 outline-none focus:ring-2 focus:ring-orange-400" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar senha, cliente ou telefone"/></label>
        <select aria-label="Filtrar situação" value={filter} onChange={e=>setFilter(e.target.value as typeof filter)} className="border border-stone-200 rounded-lg p-2.5 text-sm bg-white"><option value="active">Pedidos ativos</option><option value="all">Todos (histórico recente)</option>{Object.entries(STATUS).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select>
        <Button variant="outline" disabled={query.isFetching} onClick={()=>void query.refetch()}><RefreshCw className={'w-4 h-4 mr-2 '+(query.isFetching?'animate-spin':'')}/>Atualizar</Button>
      </section>
      <div className="flex justify-between items-center"><h2 className="font-semibold text-lg">{filter === 'active' ? 'Pedidos ativos' : filter === 'all' ? 'Pedidos' : STATUS[filter]}</h2><span className="text-sm text-stone-500">{query.data && !denied ? visible.length + ' pedido(s)' : ''}</span></div>
      {query.isLoading ? <div className="text-center py-16 text-stone-500">Carregando pedidos do PostgreSQL...</div> : !denied && query.data && visible.length === 0 ? <div className="bg-white border border-stone-200 rounded-xl text-center py-16 text-stone-500"><ShoppingBag className="mx-auto w-9 h-9 mb-3 text-stone-400"/>Nenhum pedido neste filtro.</div> : <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">{visible.map(o=><OrderCard key={o.id+":"+o.revision} order={o} busy={mutation.isPending} enabled={!query.isError} onAdvance={advance} onDocument={setDocumentOrder}/>)}</div>}
    </div>
    {chosenDocumentOrder && <DeliveryDocumentTest key={chosenDocumentOrder.id} order={chosenDocumentOrder} disabled={query.isError} onClose={()=>setDocumentOrder(null)}/>}
  </main>;
}
