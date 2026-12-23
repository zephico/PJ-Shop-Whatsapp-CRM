import { describe, expect, it } from 'vitest'
import { buildAssignmentPayload, buildPushPayload, previewForPush } from './format'

describe('previewForPush', () => {
  it('uses the text for text messages', () => {
    expect(previewForPush('text', '  hello   there ')).toBe('hello there')
  })
  it('truncates long text', () => {
    const out = previewForPush('text', 'a'.repeat(300))
    expect(out.length).toBe(120)
    expect(out.endsWith('…')).toBe(true)
  })
  it('labels media', () => {
    expect(previewForPush('image', '[Image]')).toBe('📷 Photo')
    expect(previewForPush('image', 'nice ring')).toBe('📷 Photo: nice ring')
    expect(previewForPush('audio', null)).toBe('🎤 Voice message')
    expect(previewForPush('document', '')).toBe('📄 Document')
  })
  it('hides internal placeholders', () => {
    expect(previewForPush('interactive', '[Interactive reply]')).toBe('Sent a reply')
  })
  it('falls back when empty', () => {
    expect(previewForPush('text', '')).toBe('New message')
  })
})

describe('buildPushPayload', () => {
  const base = { contentType: 'text', contentText: 'hi', conversationId: 'c 1' }
  it('titles with the contact name', () => {
    const p = buildPushPayload({ ...base, contactName: ' Asha ', contactPhone: '919999' })
    expect(p).toEqual({ title: 'Asha', body: 'hi', url: '/inbox?c=c%201', tag: 'conv-c 1' })
  })
  it('falls back to the phone number, then a generic title', () => {
    expect(buildPushPayload({ ...base, contactName: null, contactPhone: '+91 99999' }).title).toBe('+9199999')
    expect(buildPushPayload({ ...base, contactName: null, contactPhone: null }).title).toBe('New WhatsApp message')
  })
})

describe('buildAssignmentPayload', () => {
  const base = { conversationId: 'c1', contactPhone: '+91 99999 11111' }
  it('says who assigned which customer', () => {
    const p = buildAssignmentPayload({ ...base, assignerName: 'Owner', contactName: 'Asha' })
    expect(p.title).toBe('Chat assigned to you')
    expect(p.body).toBe('Owner assigned you the chat with Asha')
    expect(p.url).toBe('/inbox?c=c1')
    expect(p.tag).toBe('assign-c1')
  })
  it('falls back to the phone and a generic assigner', () => {
    const p = buildAssignmentPayload({ ...base, assignerName: null, contactName: ' ' })
    expect(p.body).toBe('A teammate assigned you the chat with +919999911111')
  })
})
