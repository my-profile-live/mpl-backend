import sanitizeHtml from "sanitize-html";

/**
 * Work-experience "responsibilities" are simple formatted text written by job seekers and shown to
 * companies and on public profiles. Only basic formatting tags survive; every attribute is removed.
 * Used when saving (schema setter) and again when sending profiles out (covers older stored data).
 */
export function cleanRichText(value) {
  if (value == null) return value;
  return sanitizeHtml(String(value), {
    allowedTags: ["b", "strong", "i", "em", "u", "ul", "ol", "li", "br", "p", "div"],
    allowedAttributes: {},
    disallowedTagsMode: "discard",
  }).slice(0, 20000);
}

export function cleanEmploymentHistory(list) {
  if (!Array.isArray(list)) return list;
  return list.map((job) => (job && typeof job === "object" ? { ...job, responsibilities: cleanRichText(job.responsibilities) } : job));
}
