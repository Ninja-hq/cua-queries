/** Map generation: what reading a page yields, and the crawl's options. */

/** What reading one page found. */
export interface PageFacts {
  url: string;
  /** Where the browser ended up, which differs from `url` after a redirect. */
  landed: string;
  links: [text: string, href: string][];
  controls: { role: string; name: string }[];
}
export type ReadPage = (url: string) => Promise<PageFacts>;

export interface CrawlOptions {
  maxPages?: number;
  /** Called after each page is read, for progress. */
  onPage?: (page: { name: string; url: string; controls: number }) => void;
}
