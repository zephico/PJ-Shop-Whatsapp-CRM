/**
 * Parse a billing-software export (CSV) into purchases (requirements
 * doc #05 / #12). Column names vary by billing system, so each field
 * accepts several common header spellings. Required: phone, invoice
 * number, date, amount. Optional: customer name, category, items.
 */

export interface ParsedPurchaseRow {
  /** Digits-only, with country code (India default), e.g. 919876543210. */
  phone: string
  invoiceNumber: string
  /** yyyy-mm-dd */
  purchaseDate: string
  amount: number
  name?: string
  category?: string
  items?: string
}

export interface PurchaseCsvError {
  /** 1-based line number in the file (header is line 1). */
  line: number
  message: string
}

export interface ParsePurchaseCsvResult {
  rows: ParsedPurchaseRow[]
  errors: PurchaseCsvError[]
  /** Required columns not found in the header. */
  missingColumns: string[]
}

const HEADER_ALIASES = {
  phone: [
    'phone', 'mobile', 'mobile no', 'mobile number', 'phone number', 'phone no',
    'contact', 'contact no', 'contact number', 'customer mobile', 'customer phone', 'whatsapp',
  ],
  invoiceNumber: [
    'invoice', 'invoice no', 'invoice number', 'invoice id', 'bill no', 'bill number',
    'bill', 'voucher no', 'voucher number', 'receipt no', 'receipt number',
  ],
  purchaseDate: ['date', 'invoice date', 'bill date', 'purchase date', 'voucher date', 'sale date'],
  amount: [
    'amount', 'total', 'net amount', 'bill amount', 'invoice amount', 'grand total',
    'total amount', 'net total', 'net', 'invoice value', 'bill value',
  ],
  name: ['name', 'customer', 'customer name', 'party', 'party name', 'client name'],
  category: ['category', 'item category', 'product category', 'item group'],
  items: ['items', 'item', 'item name', 'description', 'product', 'product name', 'particulars'],
} as const

type Field = keyof typeof HEADER_ALIASES
const REQUIRED: Field[] = ['phone', 'invoiceNumber', 'purchaseDate', 'amount']
const LABELS: Record<Field, string> = {
  phone: 'phone / mobile',
  invoiceNumber: 'invoice / bill number',
  purchaseDate: 'date',
  amount: 'amount / total',
  name: 'name',
  category: 'category',
  items: 'items',
}

function normalizeHeader(h: string): string {
  return h
    .replace(/^﻿/, '')
    .toLowerCase()
    .replace(/["'.#:_-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** CSV line split that respects double-quoted fields and "" escapes. */
export function splitCsvLine(line: string, delimiter = ','): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur.trim())
  return out
}

/**
 * Indian-first normalisation: 10-digit mobiles get 91, a leading trunk
 * 0 is dropped. Anything else keeps its digits. Returns '' if invalid.
 */
export function normalizeIndianPhone(raw: string): string {
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 10) digits = `91${digits}`
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : ''
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
}

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000
  const dt = new Date(Date.UTC(y, m - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  if (y < 1990 || y > 2100) return null
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Accepts dd/mm/yyyy, dd-mm-yy, yyyy-mm-dd, dd-MMM-yyyy, dd MMM yyyy (Indian day-first). */
export function parseBillDate(raw: string): string | null {
  const v = raw.trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i, '')
  let m = v.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]))
  m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/)
  if (m) return isoDate(Number(m[3]), Number(m[2]), Number(m[1]))
  m = v.match(/^(\d{1,2})[-/ ]([a-z]{3,9})[-/ ,]+(\d{2}|\d{4})$/i)
  if (m) {
    const month = MONTHS[m[2].toLowerCase().slice(0, 3)]
    return month ? isoDate(Number(m[3]), month, Number(m[1])) : null
  }
  return null
}

/** "₹1,25,000.50", "Rs. 1250", "1250/-" → number; null if not a number. */
export function parseAmount(raw: string): number | null {
  const cleaned = raw.replace(/rs\.?|inr|₹|\/-|,|\s/gi, '')
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null
  return Math.round(Number(cleaned) * 100) / 100
}

export function parsePurchaseCsv(text: string): ParsePurchaseCsvResult {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const headerLine = lines[0] ?? ''
  const delimiter = headerLine.includes('\t') && !headerLine.includes(',') ? '\t' : headerLine.includes(';') && !headerLine.includes(',') ? ';' : ','
  const headers = splitCsvLine(headerLine, delimiter).map(normalizeHeader)

  const index = {} as Record<Field, number>
  for (const field of Object.keys(HEADER_ALIASES) as Field[]) {
    const aliases = HEADER_ALIASES[field] as readonly string[]
    index[field] = headers.findIndex((h) => aliases.includes(h))
  }
  const missingColumns = REQUIRED.filter((f) => index[f] === -1).map((f) => LABELS[f])
  if (missingColumns.length > 0) return { rows: [], errors: [], missingColumns }

  const rows: ParsedPurchaseRow[] = []
  const errors: PurchaseCsvError[] = []
  const cell = (values: string[], field: Field) =>
    index[field] >= 0 ? (values[index[field]] ?? '').trim() : ''

  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue
    const values = splitCsvLine(lines[i], delimiter)
    const line = i + 1

    const phone = normalizeIndianPhone(cell(values, 'phone'))
    const invoiceNumber = cell(values, 'invoiceNumber')
    const purchaseDate = parseBillDate(cell(values, 'purchaseDate'))
    const amount = parseAmount(cell(values, 'amount'))

    const problems: string[] = []
    if (!phone) problems.push(`invalid phone "${cell(values, 'phone')}"`)
    if (!invoiceNumber) problems.push('missing invoice number')
    if (!purchaseDate) problems.push(`unreadable date "${cell(values, 'purchaseDate')}"`)
    if (amount == null) problems.push(`invalid amount "${cell(values, 'amount')}"`)
    if (problems.length > 0) {
      errors.push({ line, message: problems.join('; ') })
      continue
    }

    rows.push({
      phone,
      invoiceNumber,
      purchaseDate: purchaseDate!,
      amount: amount!,
      name: cell(values, 'name') || undefined,
      category: cell(values, 'category') || undefined,
      items: cell(values, 'items') || undefined,
    })
  }
  return { rows, errors, missingColumns: [] }
}
