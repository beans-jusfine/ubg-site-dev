/* NERO service configuration */
window.NERO_CONFIG = Object.freeze({
  wisp: 'wss://nero-wisp-production.up.railway.app/wisp/',
  wisps: Object.freeze([
    { name: 'Railway', url: 'wss://nero-wisp-production.up.railway.app/wisp/' },
    { name: 'Fly.io', url: 'wss://ubg-site-cf-wisp.fly.dev/wisp/' },
    { name: 'Render', url: 'wss://nero-wisp.onrender.com/wisp/' }
  ]),
  ai: 'https://nero-ai-fl.jason294022.workers.dev/',
  supabaseUrl: 'https://rxifrrzyqomzmrtpvhyl.supabase.co',
  supabaseKey: 'sb_publishable_jbpzE10aJ91jYQcWP-vt5A_yuH3jBNl',
  klipyApiKey: 'tdIveQqxPXFHLOY0l9pMw9YCS164bI2u38hFkJVc5X7YJFRv1QYQjr5ke8vGVhuv'
});
