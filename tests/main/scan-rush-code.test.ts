import { describe, expect, test } from 'vitest'
import { findRushCodes, normalizeRushCode } from '../../src/shared/scan/rushCode'

describe('normalizeRushCode', () => {
  test.each([
    ['RD/KP16-JP025', 'RD/KP16-JP025'],
    ['rd/kp16-jp025', 'RD/KP16-JP025'],
    ['KP16-JP025', 'RD/KP16-JP025'],
    ['kp16 jp025', 'RD/KP16-JP025'],
    ['kp16jp025', 'RD/KP16-JP025'],
    [' RD/5THS-JPA03 ', 'RD/5THS-JPA03'],
    ['5ths-jpa03', 'RD/5THS-JPA03']
  ])('%s → %s', (typed, code) => expect(normalizeRushCode(typed)).toBe(code))

  test.each([
    '',
    'KP16',
    'KP16-JP',
    'KP16-EN025',
    'KP16-025',
    'LOB-EN001',
    'OP05-119',
    'KP16-JP0255',
    'KP1-JP025'
  ])('rejects %s', (typed) => expect(normalizeRushCode(typed)).toBeNull())
})

describe('findRushCodes', () => {
  const prefixes = ['RD/KP16', 'RD/5THS', 'RD/ORP4']
  test('a clean read', () =>
    expect(findRushCodes('RD/KP16-JP025', prefixes)).toEqual(['RD/KP16-JP025']))
  test('no RD/ and no dash', () => expect(findRushCodes('KP16JP025')).toEqual(['RD/KP16-JP025']))
  test('letters for digits in the number', () =>
    expect(findRushCodes('RD/KP16-JPO2S', prefixes)).toEqual(['RD/KP16-JP025']))
  test('a prefix misread, put right by a known prefix', () => {
    expect(findRushCodes('KPl6-JP025', prefixes)).toEqual(['RD/KP16-JP025'])
    expect(findRushCodes('0RP4-JP055', prefixes)).toEqual(['RD/ORP4-JP055'])
  })
  test('a prefix no known prefix explains gives nothing', () =>
    expect(findRushCodes('ZZ99-JP025', prefixes)).toEqual([]))
  test('a letter number keeps its letter', () =>
    expect(findRushCodes('RD/5THS-JPA03', prefixes)).toEqual(['RD/5THS-JPA03']))
  test('noise around the code', () =>
    expect(findRushCodes('ATK 1500 RD/KP16-JP025 ©', prefixes)).toEqual(['RD/KP16-JP025']))
  test('a non-JP region is not Rush', () => expect(findRushCodes('LOB-EN001', prefixes)).toEqual([]))
  test('one code read twice is one', () =>
    expect(findRushCodes('KP16-JP025 KP16-JP025', prefixes)).toEqual(['RD/KP16-JP025']))
})

describe('findRushCodes with letter numbers', () => {
  test('S or B first gives both readings, for the catalog to decide', () =>
    expect(findRushCodes('RD/KP21-JPS01', ['RD/KP21'])).toEqual(['RD/KP21-JP501', 'RD/KP21-JPS01']))
  test('an unambiguous letter is a letter', () =>
    expect(findRushCodes('RD/WC24-JPR01', ['RD/WC24'])).toEqual(['RD/WC24-JPR01']))
})
