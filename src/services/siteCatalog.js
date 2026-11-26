/** The public pages and switchable features the control center can manage. */
export const SEO_PAGES = [
  { path: "/", label: "Home" },
  { path: "/about", label: "About" },
  { path: "/pricing", label: "Pricing" },
  { path: "/faq", label: "FAQ" },
  { path: "/contact", label: "Contact" },
  { path: "/privacy-policy", label: "Privacy policy" },
  { path: "/blog", label: "Blog (home page of the blog)" },
  { path: "/login", label: "Log in" },
  { path: "/signup", label: "Sign up (role choice)" },
  { path: "/signup/jobseeker", label: "Job seeker sign up" },
  { path: "/signup/company", label: "Company sign up" },
];

/** Pages that can show a "coming soon" screen instead of their content. */
export const COMING_SOON_PAGES = ["/about", "/pricing", "/faq", "/contact", "/blog"];

export const FEATURES = [
  { key: "referral", label: "Refer & Earn", description: "The referral page, codes, links and wallet history for job seekers.", paths: ["/referral"] },
  { key: "candidateSearch", label: "Candidate search", description: "Browse, save and shortlist candidates for companies.", paths: ["/candidates", "/saved"] },
  { key: "extraCredits", label: "Extra credits and leads", description: "Buying more credits or leads on top of a plan.", paths: [] },
];

export const featureKeys = FEATURES.map((f) => f.key);

/**
 * Whole parts of the platform the developer can switch off for everyone, admins included.
 * Unlike "coming soon", a switched-off module disappears: menus, admin tabs and its server routes.
 * The developer console keeps full access so the data can still be seen and the module switched back on.
 */
export const MODULES = [
  { key: "referrals", label: "Employee referrals", description: "Refer & Earn for job seekers (page, codes, links, wallet and wallet spending at checkout), new referral rewards, and the Referrals tab in the admin panel." },
  { key: "blog", label: "Blog", description: "The public blog (it answers \"not found\" and leaves the sitemap), the blog links on the site, and the Blog tab in the admin panel. Blog managers cannot sign in while it is off." },
  { key: "blogManagers", label: "Blog managers", description: "Blog manager sign-in and the Team tab where admins manage blog manager accounts. Accounts are kept and work again when switched back on." },
];
export const moduleKeys = MODULES.map((m) => m.key);

/** The built-in robots.txt. {ORIGIN} is replaced with the site address. */
export const DEFAULT_ROBOTS = `# Public pages are open to search engines and AI crawlers.
# Signed-in app pages stay out of search.

User-agent: *
User-agent: GPTBot
User-agent: ChatGPT-User
User-agent: OAI-SearchBot
User-agent: ClaudeBot
User-agent: anthropic-ai
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: Amazonbot
User-agent: Bytespider
User-agent: CCBot
User-agent: meta-externalagent
Allow: /
Disallow: /dashboard
Disallow: /profile
Disallow: /candidates
Disallow: /activity
Disallow: /company/
Disallow: /saved
Disallow: /login
Disallow: /signup
Disallow: /otp
Disallow: /forgot-password
Disallow: /reset-password
Disallow: /complete-payment
Disallow: /payment
Disallow: /support
Disallow: /admin
Disallow: /agent
Disallow: /a/
Disallow: /referral
Disallow: /wallet
Disallow: /*?ref=

# The blog is open to every crawler, including AI search bots.
Allow: /blog
Allow: /blog/

Sitemap: {ORIGIN}/sitemap.xml

# llms.txt: {ORIGIN}/llms.txt
# llms-full.txt: {ORIGIN}/llms-full.txt
# blog RSS: {ORIGIN}/blog/rss.xml
# ai-catalog: {ORIGIN}/ai-catalog.json
`;
