import { describe, expect, it } from 'vitest'
import { appEnquiryAcquisition, detectAppEnquiry } from '@/lib/whatsapp/app-enquiry'
import { parseCustomerAcquisitionFromInbound } from '@/lib/whatsapp/customer-acquisition'
import { detectWebsiteEnquiryIntent } from '@/lib/whatsapp/website-enquiry'

const PRODUCT = `Hi PRADEEP JEWELLERS,

I'm interested in this piece:

Product: Arya Pear Diamond Twist Bracelet for Special Occasions - 14K Yellow Gold
SKU: BRAC112
Metal: gold
Purity: 14K
Weight: 3.763 g
Price: ₹2,37,976

My details:
Name: Pratham Shah
Mobile: 6353485837

Please share availability and next steps. Thank you!`

const SCHEME = `Hi PRADEEP JEWELLERS,

I would like to enroll in your savings scheme. Details below:

Shubharambh Yojana 11+1

My details:
Name: Pratham Shah
Mobile: 6353485837

Please share enrollment steps. Thank you!`

describe('detectAppEnquiry', () => {
  it('recognises a product enquiry and reads product and SKU', () => {
    const r = detectAppEnquiry(PRODUCT)
    expect(r?.kind).toBe('product')
    expect(r?.sku).toBe('BRAC112')
    expect(r?.product).toContain('Arya Pear Diamond Twist Bracelet')
  })

  it('recognises a savings scheme enquiry', () => {
    expect(detectAppEnquiry(SCHEME)?.kind).toBe('scheme')
  })

  it('survives small edits (curly apostrophe, extra spaces, different store name)', () => {
    const edited = PRODUCT.replace("I'm", 'I’m').replace('PRADEEP JEWELLERS', 'Pradeep   Jewellers Surat')
    expect(detectAppEnquiry(edited)?.kind).toBe('product')
  })

  it('needs at least two phrases, so ordinary chat is not tagged', () => {
    expect(detectAppEnquiry("I'm interested in this piece")).toBeNull()
    expect(detectAppEnquiry('Hi, what is the gold rate today?')).toBeNull()
    expect(detectAppEnquiry(null)).toBeNull()
  })
})

describe('app enquiry as an acquisition source', () => {
  it('sets source pradeep_jewellers_app with the product', () => {
    const a = appEnquiryAcquisition(detectAppEnquiry(PRODUCT)!)
    expect(a.source).toBe('pradeep_jewellers_app')
    expect(a.source_detail).toBe('product_enquiry')
    expect(a.content).toContain('BRAC112')
  })

  it('wins over website buttons even when the product name looks like one', () => {
    const ring = PRODUCT.replace('Arya Pear Diamond Twist Bracelet', 'Gold Diamond Ring')
    expect(detectWebsiteEnquiryIntent(ring)).toBeNull()
    const parsed = parseCustomerAcquisitionFromInbound({
      inboundText: ring,
      isFirstInboundMessage: true,
    })
    expect(parsed?.source).toBe('pradeep_jewellers_app')
  })

  it('scheme enquiry is recorded as scheme_enquiry', () => {
    const parsed = parseCustomerAcquisitionFromInbound({
      inboundText: SCHEME,
      isFirstInboundMessage: true,
    })
    expect(parsed?.source).toBe('pradeep_jewellers_app')
    expect(parsed?.source_detail).toBe('scheme_enquiry')
  })
})
