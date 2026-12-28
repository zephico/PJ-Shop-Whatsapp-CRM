/**
 * Minimal in-memory stand-in for the Supabase query builder, for unit
 * tests of server code. Supports the chain methods this codebase uses:
 * select / insert / update / upsert + eq / in / gte / lte / order /
 * limit / range / maybeSingle / single. Not a full PostgREST emulator.
 */
type Row = Record<string, unknown>
type Filter = (row: Row) => boolean

let idSeq = 0

class FakeQuery implements PromiseLike<{ data: unknown; error: null | { message: string }; count?: number }> {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' | null = null
  private filters: Filter[] = []
  private payload: Row | Row[] | null = null
  private onConflict: string | null = null
  private returning = false
  private singleMode: 'single' | 'maybe' | null = null
  private limitN: number | null = null

  constructor(private db: FakeSupabase, private table: string) {}

  select(_cols?: string) {
    if (this.op === null) this.op = 'select'
    else this.returning = true
    return this
  }
  insert(rows: Row | Row[]) {
    this.op = 'insert'
    this.payload = rows
    return this
  }
  delete() {
    this.op = 'delete'
    return this
  }
  update(patch: Row) {
    this.op = 'update'
    this.payload = patch
    return this
  }
  upsert(rows: Row | Row[], opts?: { onConflict?: string }) {
    this.op = 'upsert'
    this.payload = rows
    this.onConflict = opts?.onConflict ?? 'id'
    return this
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v)
    return this
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]))
    return this
  }
  gte(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) >= v)
    return this
  }
  lte(col: string, v: string | number) {
    this.filters.push((r) => (r[col] as string | number) <= v)
    return this
  }
  /** Only the "col.not.is.null" form, comma-separated (any one must hold). */
  or(expr: string) {
    const terms = expr.split(',').map((t) => {
      const m = /^(\w+)\.not\.is\.null$/.exec(t.trim())
      if (!m) throw new Error(`FakeSupabase.or: unsupported filter "${t}"`)
      return m[1]
    })
    this.filters.push((r) => terms.some((col) => r[col] != null))
    return this
  }
  order() {
    return this
  }
  limit(n: number) {
    this.limitN = n
    return this
  }
  range(from: number, to: number) {
    this.limitN = to - from + 1
    return this
  }
  maybeSingle() {
    this.singleMode = 'maybe'
    return this
  }
  single() {
    this.singleMode = 'single'
    return this
  }

  private run() {
    const rows = (this.db.tables[this.table] ??= [])
    const match = (r: Row) => this.filters.every((f) => f(r))
    let data: Row[] = []
    if (this.op === 'select' || this.op === null) {
      data = rows.filter(match)
    } else if (this.op === 'insert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload!]
      data = list.map((r) => ({ id: `id-${++idSeq}`, ...r }))
      rows.push(...data)
    } else if (this.op === 'delete') {
      data = rows.filter(match)
      this.db.tables[this.table] = rows.filter((r) => !match(r))
    } else if (this.op === 'update') {
      data = rows.filter(match)
      for (const r of data) Object.assign(r, this.payload)
    } else if (this.op === 'upsert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload!]
      const keys = this.onConflict!.split(',')
      for (const r of list) {
        const existing = rows.find((x) => keys.every((k) => x[k] === r[k]))
        if (existing) {
          Object.assign(existing, r)
          data.push(existing)
        } else {
          const created = { id: `id-${++idSeq}`, ...r }
          rows.push(created)
          data.push(created)
        }
      }
    }
    this.db.log.push({ table: this.table, op: this.op ?? 'select', payload: this.payload })
    if (this.limitN != null) data = data.slice(0, this.limitN)
    const copy = data.map((r) => ({ ...r }))
    if (this.singleMode) {
      return { data: copy[0] ?? null, error: null }
    }
    const returnsRows = this.op === 'select' || this.op === null || this.returning
    return { data: returnsRows ? copy : null, error: null, count: copy.length }
  }

  then<T1, T2>(
    onfulfilled?: ((v: { data: unknown; error: null | { message: string }; count?: number }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected)
  }
}

export class FakeSupabase {
  tables: Record<string, Row[]> = {}
  log: { table: string; op: string; payload: unknown }[] = []
  constructor(seed: Record<string, Row[]> = {}) {
    for (const [t, rows] of Object.entries(seed)) this.tables[t] = rows.map((r) => ({ ...r }))
  }
  from(table: string) {
    return new FakeQuery(this, table)
  }
  rows(table: string) {
    return this.tables[table] ?? []
  }
}
