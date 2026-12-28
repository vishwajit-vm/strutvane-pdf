/**
 * The public-disk heuristic behind the boot warning (RFC-0032 §5.3; form-builder's rules).
 */
import { describe, expect, it } from 'vitest'
import { isPublicDisk } from '../src/public-disk.ts'

describe('isPublicDisk', () => {
  it.each([
    [undefined, 'public', true],
    [{ disks: { files: { visibility: 'public' } } }, 'files', true],
    [{ disks: { files: { public: true } } }, 'files', true],
    [{ disks: { files: { public: { url: '/files' } } } }, 'files', true],
    [{ disks: { files: { visibility: 'private' } } }, 'files', false],
    [{ disks: { files: { public: false } } }, 'files', false],
    [{ disks: { files: { public: null } } }, 'files', false],
    [{ disks: { other: { visibility: 'public' } } }, 'files', false],
    [{ disks: { files: 'public' } }, 'files', false],
    [{ disks: [] }, 'files', false],
    [{}, 'files', false],
    ['config', 'files', false],
    [undefined, 'local', false],
  ])('%j, %s → %s', (filesystems, name, expected) => {
    expect(isPublicDisk(filesystems, name)).toBe(expected)
  })

  it('reads only own keys', () => {
    const disks = Object.create({ files: { visibility: 'public' } }) as Record<string, unknown>
    expect(isPublicDisk({ disks }, 'files')).toBe(false)
  })
})
