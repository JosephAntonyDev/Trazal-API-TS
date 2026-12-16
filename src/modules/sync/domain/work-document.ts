import { ApplicationError, invalid } from '../../../shared/domain/application-error.js';

export interface WorkDocument {
  schemaVersion: 2 | 3;
  incomes?: WorkDocument['expenses'];
  moneyPlan?: { conceptId: string; date: string; amount: string }[];
  work: { id: string; title: string; type: string; scope: string; vat: string | null; createdAt: string; startDate: string; endDate: string };
  frozen: boolean;
  concepts: { id: string; code: string; description: string; unit: string; quantity: string; unitPrice: string; plannedStartDate: string; plannedEndDate: string }[];
  plan: { conceptId: string; date: string; quantity: string }[];
  progress: { id: string; conceptId: string; date: string; quantity: string; note: string }[];
  expenses: { id: string; date: string; category: string; description: string; amount: string; vat: string }[];
}
export interface LegacyWorkDocument {
  schemaVersion: 1;
  work: { id: string; title: string; type: string; scope: string; vat: string | null; createdAt: string };
  frozen: boolean;
  concepts: { id: string; code: string; description: string; unit: string; quantity: string; unitPrice: string }[];
  plan: { conceptId: string; date: string; quantity: string }[];
  progress: { id: string; conceptId: string; date: string; quantity: string; note: string }[];
  expenses: { id: string; date: string; category: string; description: string; amount: string; vat: string }[];
}
export interface ActualConceptDates { conceptId: string; actualStartDate: string | null; actualEndDate: string | null }
export const MAX_BODY = 512 * 1024;
const types = ['Caminos y carreteras','Agua potable y drenaje','Escuelas','Electrificación','Edificación','Otra obra civil'];
const categories = ['Materiales','Mano de obra','Maquinaria','Subcontratos','Servicios','Gastos de oficina','Gastos de oficina de campo','Depreciación, mantenimiento y rentas','Indirectos','Otros gastos'];
export function id(value: unknown): string { if(typeof value !== 'string' || value.length!==32 || !/^[0-9a-f]{32}$/.test(value)) invalid('Identificador inválido.'); return value as string; }
function object(v: unknown, keys: string[]): Record<string, unknown> {
  if(!v || typeof v !== 'object' || Array.isArray(v)) invalid('Se esperaba un objeto.');
  const o=v as Record<string,unknown>;
  if(Object.keys(o).length !== keys.length || keys.some(k=>!Object.hasOwn(o,k))) invalid('Campos desconocidos o incompletos.');
  return o;
}
function str(v: unknown, max: number, required=false): string { if(typeof v!=='string' || v.length>max || (required&&!v.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) invalid('Texto inválido.'); return v as string; }
function list(v: unknown, max: number): unknown[] { if(!Array.isArray(v)||v.length>max) invalid('Demasiados registros o lista inválida.');return v as unknown[]; }
function date(v: unknown): string {
  const s=str(v,10,true);if(!/^\d{4}-\d{2}-\d{2}$/.test(s) || s<'1900-01-01' || s>'2100-12-31' || !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0,10)!==s) invalid('Fecha inválida.');return s;
}
// Scaled integers, never floating point comparisons for contracted quantities or monetary limits.
function decimal(v: unknown, scale: number, max: bigint, positive=false): bigint {
  const s=str(v,40,true);const re=new RegExp('^(0|[1-9][0-9]*)(\\.[0-9]{1,'+scale+'})?$');
  if(!re.test(s)) invalid('Usa un decimal no negativo en texto, sin exponentes ni separadores.');
  const [a,b='']=s.split('.');const n=BigInt(a!)*10n**BigInt(scale)+BigInt(b.padEnd(scale,'0'));
  if(n>max*10n**BigInt(scale)||(positive&&n===0n)) invalid('Importe o cantidad fuera de rango.');return n;
}
function unique(set: Set<string>, key: string) { if(set.has(key)) invalid('Registro duplicado.');set.add(key); }
const bondTypes = ['Fianza de anticipo', 'Fianza de cumplimiento', 'Endoso y vicios ocultos',
  'Penalización por incumplimiento', 'Seguros generales'];
const overhead = ['Honorarios, sueldos y prestaciones', 'Depreciación, mantenimiento y rentas',
  'Servicios', 'Gastos de oficina', 'Seguros y fianzas',
  ...bondTypes.map(item => 'Seguros y fianzas · ' + item)];
const financialCategories = [...categories, 'Equipo y herramienta menor',
  ...overhead.map(item => 'Central · ' + item),
  ...[...overhead, 'Trabajos previos y auxiliares'].map(item => 'Campo · ' + item)];

function validateMovements(input: unknown, allowed: string[]) {
  const ids = new Set<string>();
  for (const item of list(input, 5000)) {
    const entry = object(item, ['id','date','category','description','amount','vat']);
    unique(ids, id(entry.id));
    date(entry.date);
    if (!allowed.includes(str(entry.category, 80))) invalid('Categoría inválida.');
    str(entry.description, 500, true);
    decimal(entry.amount, 2, 1000000000000n, true);
    decimal(entry.vat, 2, 100n);
  }
}

export function validateDocument(input: unknown, workId: string): WorkDocument {
  const financial = (input as {schemaVersion?:unknown} | null)?.schemaVersion === 3;
  const keys = ['schemaVersion','work','frozen','concepts','plan','progress','expenses'];
  const d = object(input, financial ? [...keys, 'incomes', 'moneyPlan'] : keys);
  if((d.schemaVersion!==2 && !financial) || typeof d.frozen!=='boolean') invalid('Versión de documento incompatible.');
  const w=object(d.work,['id','title','type','scope','vat','createdAt','startDate','endDate']);if(id(w.id)!==workId) invalid('La obra no coincide con la ruta.');
  str(w.title,180,true);if(!types.includes(str(w.type,80)))invalid('Tipo de obra desconocido.');str(w.scope,240);
  if(w.vat!==null)decimal(w.vat,10,100n);
  const created=str(w.createdAt,40,true);if(!/^\d{4}-\d\d-\d\dT.*(?:Z|\+00:00)$/.test(created)||!Number.isFinite(Date.parse(created)))invalid('Fecha de creación inválida.');
  const projectStart=date(w.startDate),projectEnd=date(w.endDate);if(projectStart>projectEnd)invalid('El inicio del proyecto debe ser anterior o igual a su fin.');
  const amounts = new Map<string,bigint>();
  const quantities=new Map<string,bigint>();const codes=new Set<string>();
  const conceptDates=new Map<string,{start:string;end:string}>();
  for(const item of list(d.concepts,2000)) {
    const c=object(item,['id','code','description','unit','quantity','unitPrice','plannedStartDate','plannedEndDate']);const key=id(c.id);
    if(quantities.has(key))invalid('Concepto duplicado.');unique(codes,str(c.code,40,true).trim().toUpperCase());str(c.description,500,true);str(c.unit,30,true);
    const start=date(c.plannedStartDate),end=date(c.plannedEndDate);
    if(start>end)invalid('El inicio planeado del concepto debe ser anterior o igual a su fin.');
    if(start<projectStart||end>projectEnd)invalid('Las fechas planeadas del concepto deben quedar dentro de las fechas del proyecto.');
    conceptDates.set(key,{start,end});
    const quantity = decimal(c.quantity, 4, 100000000n, true);
    quantities.set(key, quantity * 1000000n);
    // Dos escalas de cuatro decimales a centavos, redondeando mitades hacia arriba.
    amounts.set(key, (quantity * decimal(c.unitPrice, 4, 100000000n) + 500000n) / 1000000n);
  }
  const planned=new Map<string,bigint>();const dates=new Set<string>();
  for(const item of list(d.plan,10000)) {
    const p=object(item,['conceptId','date','quantity']);const key=id(p.conceptId);if(!quantities.has(key))invalid('Programa sin concepto.');
    const day=date(p.date),window=conceptDates.get(key)!;
    if(day<window.start||day>window.end)invalid('La fecha del programa debe quedar dentro del periodo planeado del concepto.');
    unique(dates,key+day);const sum=(planned.get(key)??0n)+decimal(p.quantity,4,100000000n,true)*1000000n;
    if(sum>quantities.get(key)!)invalid('El programa excede la cantidad contratada.');planned.set(key,sum);
  }
  if(d.frozen) {
    if(!quantities.size)invalid('No se puede fijar una obra vacía.');
    for(const [key,quantity] of quantities)if(planned.get(key)!==quantity)invalid('Línea base incompleta.');
  }
  const ids=new Set<string>();const progressDates=new Set<string>();const series=new Map<string,{date:string;quantity:bigint}[]>();
  const today=new Date().toISOString().slice(0,10);
  for(const item of list(d.progress,5000)) {
    const p=object(item,['id','conceptId','date','quantity','note']);unique(ids,id(p.id));const key=id(p.conceptId);
    if(!d.frozen || !quantities.has(key))invalid('Avance sin línea base o concepto.');
    const day=date(p.date);if(day>today)invalid('Avance futuro.');unique(progressDates,key+day);str(p.note,500);
    const quantity=decimal(p.quantity,10,100000000n,true);if(quantity>quantities.get(key)!)invalid('El avance supera el 100 %.');
    const group=series.get(key)??[];group.push({date:day,quantity});series.set(key,group);
  }
  for(const group of series.values()) {group.sort((a,b)=>a.date.localeCompare(b.date));let last=0n;for(const p of group){if(p.quantity<last)invalid('El avance acumulado disminuye.');last=p.quantity;}}
  validateMovements(d.expenses, financial ? financialCategories : categories);
  if (financial) {
    validateMovements(d.incomes, ['Anticipo', 'Estimación cobrada']);
    const totals = new Map<string,bigint>();
    const moneyDates = new Set<string>();
    for (const item of list(d.moneyPlan, 10000)) {
      const entry = object(item, ['conceptId','date','amount']);
      const key = id(entry.conceptId);
      const window = conceptDates.get(key);
      const day = date(entry.date);
      if (!window || day < window.start || day > window.end) invalid('Importe fuera del periodo del concepto.');
      unique(moneyDates, key + day);
      const sum = (totals.get(key) ?? 0n) + decimal(entry.amount, 2, 10000000000000000n, true);
      if (sum > amounts.get(key)!) invalid('El reparto excede el importe contratado.');
      totals.set(key, sum);
    }
    if (d.frozen) for (const [key,sum] of totals)
      if (sum !== amounts.get(key)) invalid('Reparto monetario incompleto.');
  }
  return input as WorkDocument;
}
export function deriveActualDates(document: WorkDocument | LegacyWorkDocument): ActualConceptDates[] {
  const progressByConcept=new Map<string,WorkDocument['progress']>();
  for(const item of document.progress) {
    const records=progressByConcept.get(item.conceptId)??[];
    records.push(item);progressByConcept.set(item.conceptId,records);
  }
  return document.concepts.map(concept=>{
    const progress=(progressByConcept.get(concept.id)??[]).sort((a,b)=>a.date.localeCompare(b.date));
    const start=progress.find(item=>decimal(item.quantity,10,100000000n,true)>0n)?.date??null;
    const target=decimal(concept.quantity,4,100000000n,true)*1000000n;
    const end=progress.find(item=>decimal(item.quantity,10,100000000n,true)>=target)?.date??null;
    return {conceptId:concept.id,actualStartDate:start,actualEndDate:end};
  });
}
export function canonical(value: unknown): string {
  if(Array.isArray(value)) return '['+value.map(canonical).join(',')+']';
  if(value!==null && typeof value==='object') return '{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
  return JSON.stringify(value);
}
function keyed<T>(items:T[],key:(item:T)=>string) { return new Map(items.map(item=>[key(item),canonical(item)])); }
function unchanged<T>(old:T[],next:T[],key:(item:T)=>string,exact:boolean) {
  const right=keyed(next,key);if(exact&&old.length!==next.length)return false;
  return [...keyed(old,key)].every(([k,v])=>right.get(k)===v);
}
function unchangedLegacyConcepts(old:LegacyWorkDocument['concepts'],next:WorkDocument['concepts']) {
  if(old.length!==next.length)return false;
  const updated=new Map(next.map(concept=>{
    const {plannedStartDate:_start,plannedEndDate:_end,...fields}=concept;
    return [concept.id,canonical(fields)] as const;
  }));
  return old.every(concept=>updated.get(concept.id)===canonical(concept));
}
export function validateTransition(old: WorkDocument | LegacyWorkDocument, next: WorkDocument) {
  if (old.schemaVersion === 3) {
    if (next.schemaVersion !== 3) throw new ApplicationError('version_downgrade', 'Actualiza Trazal para guardar esta obra.');
    const retained = new Set(next.incomes?.map(i => i.id));
    if (old.incomes?.some(i => !retained.has(i.id))) throw new ApplicationError('income_deletion', 'No se permite eliminar ingresos.');
  }
  const priorMoney = old.schemaVersion === 3 ? old.moneyPlan ?? [] : [];
  if (old.frozen && !unchanged(priorMoney, next.moneyPlan ?? [], p => p.conceptId + p.date, true))
    throw new ApplicationError('immutable_baseline','El reparto monetario está fijado.');
  if(old.work.createdAt!==next.work.createdAt) throw new ApplicationError('immutable_creation','La fecha de creación no se modifica.');
  const conceptsUnchanged=old.schemaVersion===1
    ? unchangedLegacyConcepts(old.concepts,next.concepts)
    : unchanged(old.concepts,next.concepts,c=>c.id,true);
  if(old.frozen && (!next.frozen || !conceptsUnchanged || !unchanged(old.plan,next.plan,p=>p.conceptId+p.date,true)))
    throw new ApplicationError('immutable_baseline','La línea base fijada no puede reemplazarse.');
  if(!unchanged(old.progress,next.progress,p=>p.id,false))throw new ApplicationError('immutable_progress','Los cortes existentes requieren un flujo de corrección con historial.');
  const expenses=new Set(next.expenses.map(e=>e.id));if(old.expenses.some(e=>!expenses.has(e.id)))throw new ApplicationError('expense_deletion','La eliminación de gastos no está habilitada.');
}
