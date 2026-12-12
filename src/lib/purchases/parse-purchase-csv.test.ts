import { describe, it, expect } from 'vitest'
import {
  normalizeIndianPhone,
  parseAmount,
  parseBillDate,
  parsePurchaseCsv,
  splitCsvLine,
} from './parse-purchase-csv'

describe('normalizeIndianPhone', () => {
  it('adds 91 to 10-digit mobiles and strips formatting / trunk 0', () => {
    expect(normalizeIndianPhone('98765 43210')).toBe('919876543210')
    expect(normalizeIndianPhone('+91-98765-43210')).toBe('919876543210')
    expect(normalizeIndianPhone('09876543210')).toBe('919876543210')
    expect(normalizeIndianPhone('00919876543210')).toBe('919876543210')
    expect(normalizeIndianPhone('919876543210')).toBe('919876543210')
  })
  it('rejects junk', () => {
    expect(normalizeIndianPhone('')).toBe('')
    expect(normalizeIndianPhone('12345')).toBe('')
    expect(normalizeIndianPhone('N/A')).toBe('')
  })
})

describe('parseBillDate', () => {
  it('reads Indian day-first and ISO formats', () => {
    expect(parseBillDate('05/03/2026')).toBe('2026-03-05')
    expect(parseBillDate('5-3-26')).toBe('2026-03-05')
    expect(parseBillDate('2026-03-05')).toBe('2026-03-05')
    expect(parseBillDate('05-Mar-2026')).toBe('2026-03-05')
    expect(parseBillDate('5 March 2026')).toBe('2026-03-05')
    expect(parseBillDate('05/03/2026 14:30')).toBe('2026-03-05')
  })
  it('rejects impossible dates', () => {
    expect(parseBillDate('31/02/2026')).toBeNull()
    expect(parseBillDate('13/13/2026')).toBeNull()
    expect(parseBillDate('yesterday')).toBeNull()
  })
})

describe('parseAmount', () => {
  it('handles rupee symbols, Indian grouping and /-', () => {
    expect(parseAmount('₹1,25,000.50')).toBe(125000.5)
    expect(parseAmount('Rs. 1250')).toBe(1250)
    expect(parseAmount('1250/-')).toBe(1250)
    expect(parseAmount('INR 99')).toBe(99)
  })
  it('rejects non-numbers and negatives', () => {
    expect(parseAmount('abc')).toBeNull()
    expect(parseAmount('-100')).toBeNull()
    expect(parseAmount('')).toBeNull()
  })
})

describe('splitCsvLine', () => {
  it('keeps commas inside quotes and unescapes ""', () => {
    expect(splitCsvLine('a,"1,25,000","say ""hi"""')).toEqual(['a', '1,25,000', 'say "hi"'])
  })
})

describe('parsePurchaseCsv', () => {
  it('maps common billing headers and reports bad rows by line', () => {
    const csv = [
      'Bill No,Bill Date,Customer Name,Mobile No,Net Amount,Item Group',
      'INV-1,05/03/2026,Asha,98765 43210,"₹1,25,000",Necklace',
      'INV-2,06/03/2026,Ravi,not-a-phone,5000,Ring',
      '',
      'INV-3,31/02/2026,Meena,9123456789,abc,Ring',
    ].join('\r\n')
    const r = parsePurchaseCsv(csv)
    expect(r.missingColumns).toEqual([])
    expect(r.rows).toEqual([
      {
        phone: '919876543210',
        invoiceNumber: 'INV-1',
        purchaseDate: '2026-03-05',
        amount: 125000,
        name: 'Asha',
        category: 'Necklace',
        items: undefined,
      },
    ])
    expect(r.errors.map((e) => e.line)).toEqual([3, 5])
    expect(r.errors[1].message).toMatch(/date/)
    expect(r.errors[1].message).toMatch(/amount/)
  })

  it('lists missing required columns', () => {
    const r = parsePurchaseCsv('Name,Phone\nAsha,9876543210')
    expect(r.rows).toEqual([])
    expect(r.missingColumns).toEqual(['invoice / bill number', 'date', 'amount / total'])
  })

  it('handles a BOM and semicolon-separated exports', () => {
    const r = parsePurchaseCsv('﻿Invoice No;Date;Phone;Total\nA1;2026-01-02;9876543210;100')
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0].invoiceNumber).toBe('A1')
  })
})
