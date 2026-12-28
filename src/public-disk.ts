/**
 * Is the disk PDFs are stored on public (RFC-0032 §5.3)?
 *
 * Invoices and reports are private by default, and `store()` writes each file `private`. But a
 * public disk is served by the app under its public URL, so the provider warns at boot when the
 * configured (or the app's default) disk is one. Framework 0.5.8 has no way to ask a disk
 * whether it is private (RFC-0029 item J), so this reads the disk's settings with the same rules
 * as form-builder: the disk named `public`, or one with `visibility: 'public'` or a `public`
 * setting. It is a heuristic for a warning only; once `StorageManager.isPrivate()` ships
 * (framework 0.6.0, framework#76) the warning becomes a refusal.
 *
 * @module
 */
import { isPlainObject } from './limits.ts'

/**
 * Whether `config/filesystems.ts` (`filesystems`, as the config repository holds it) declares
 * the disk `name` public.
 *
 * @example
 * isPublicDisk({ disks: { public: { driver: 'local', visibility: 'public' } } }, 'public') // true
 */
export function isPublicDisk(filesystems: unknown, name: string): boolean {
  if (name === 'public') return true
  if (!isPlainObject(filesystems)) return false
  const disks = filesystems['disks']
  if (!isPlainObject(disks) || !Object.hasOwn(disks, name)) return false
  const disk = disks[name]
  if (!isPlainObject(disk)) return false
  const exposed = disk['public']
  return (
    disk['visibility'] === 'public' ||
    exposed === true ||
    (typeof exposed === 'object' && exposed !== null)
  )
}
