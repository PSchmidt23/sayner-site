// The one place for addresses and the public key. The key is meant to be
// public, as in the iPhone app: the server's rules decide who sees what.
// Never put the service-role key here.
export const SERVER = "https://aaojqknqyciqolxjjhmo.supabase.co";
export const KEY = "";
// Once the photos are at Cloudflare: the media worker's address. Empty means
// Supabase. The same address has to go in the page's Content-Security-Policy.
export const MEDIA = "";
