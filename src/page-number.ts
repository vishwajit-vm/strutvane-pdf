/**
 * Page numbers without callbacks (RFC-0032 §4).
 *
 * react-pdf numbers pages through a `render` callback on `Text`. Callbacks can't cross to the
 * render worker (layout runs there so it can be stopped at the deadline), and a callback that
 * runs during layout escapes the checks, so this package takes a **format string** instead and
 * the worker builds the callback from it.
 *
 * @module
 */
import { createElement, type ReactElement } from 'react'

/**
 * Props of {@link PageNumber}.
 *
 * @example
 * const props: PageNumberProps = { format: 'Page {pageNumber} of {totalPages}', fixed: true }
 */
export interface PageNumberProps {
  /**
   * The text, with `{pageNumber}`, `{totalPages}`, `{subPageNumber}` or `{subPageTotalPages}`
   * where the numbers go (no other `{…}`). At most 200 characters.
   */
  readonly format: string
  /** Repeat on every page (default `true`: a footer). */
  readonly fixed?: boolean
  /** A style object (or a list), as on `Text`. */
  readonly style?: Readonly<Record<string, unknown>> | readonly Readonly<Record<string, unknown>>[]
}

/**
 * A page number, such as `Page 2 of 5`, usually in a fixed footer.
 *
 * @example
 * h(PageNumber, { format: '{pageNumber} / {totalPages}', style: { position: 'absolute', bottom: 20, right: 40 } })
 */
export function PageNumber({ format, fixed = true, style }: PageNumberProps): ReactElement {
  return createElement('TEXT', {
    pageNumberFormat: format,
    fixed,
    ...(style === undefined ? {} : { style }),
  })
}

/** What react-pdf passes a `render` callback. */
interface PageInfo {
  readonly pageNumber?: number
  readonly totalPages?: number
  readonly subPageNumber?: number
  readonly subPageTotalPages?: number
}

/**
 * The text for one page (used by the render worker).
 *
 * @example
 * formatPageNumber('{pageNumber} / {totalPages}', { pageNumber: 2, totalPages: 5 }) // '2 / 5'
 */
export function formatPageNumber(format: string, page: PageInfo): string {
  return format.replace(
    /\{(pageNumber|totalPages|subPageNumber|subPageTotalPages)\}/g,
    (_, name: keyof PageInfo) => String(page[name] ?? ''),
  )
}
