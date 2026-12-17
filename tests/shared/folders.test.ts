import { MAX_FOLDERS, UNFILED, FolderNameError, checkFolderName } from '../../src/shared/folders'

describe('checkFolderName', () => {
  it('trims', () => expect(checkFolderName('  Dad ')).toBe('Dad'))
  it('refuses an empty name', () => {
    expect(() => checkFolderName('')).toThrow(FolderNameError)
    expect(() => checkFolderName('   ')).toThrow(FolderNameError)
  })
  it('refuses over 40 characters, accepts 40', () => {
    expect(() => checkFolderName('x'.repeat(41))).toThrow(FolderNameError)
    expect(checkFolderName('x'.repeat(40))).toHaveLength(40)
  })
  it('has the agreed constants', () => {
    expect(MAX_FOLDERS).toBe(50)
    expect(UNFILED).toBe('unfiled')
  })
})
