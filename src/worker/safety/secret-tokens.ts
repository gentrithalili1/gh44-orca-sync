import type { Hit } from './secret-hit'

/**
 * Formats that are a secret wherever they appear. Every repeat has a fixed length or can't start again
 * inside its own match, so the time stays linear however long the line is.
 */
const TOKEN_PATTERNS = [
  // GitHub and GitLab
  /\bgh[pousr]_[A-Za-z0-9]{30}/,
  /\bgithub_pat_[A-Za-z0-9_]{30}/,
  /\bgl(?:pat|oat|rt|dt|cbt|ptt|ft|soat|agent|imt)-[A-Za-z0-9_-]{20}/,
  // OpenAI, Anthropic and Hugging Face
  /\bsk-(?:ant|proj|svcacct|admin|or)-[A-Za-z0-9_-]{16}/,
  /\bsk-[A-Za-z0-9]{32}/,
  /\bhf_[A-Za-z0-9]{30}/,
  // Linear
  /\blin_(?:api|oauth)_[A-Za-z0-9]{30}/,
  // Slack
  /\bxox[abeoprs]-[A-Za-z0-9-]{10}/,
  /\bxapp-\d-[A-Za-z0-9-]{10}/,
  /hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]{20}/,
  // Discord
  /discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/\d{15,21}\/[A-Za-z0-9_-]{30}/,
  /\b[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6,7}\.[A-Za-z0-9_-]{27}/,
  // Telegram
  /\b\d{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/,
  // SendGrid
  /\bSG\.[A-Za-z0-9_-]{16,32}\.[A-Za-z0-9_-]{32}/,
  // AWS
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  // Google
  /\bAIza[A-Za-z0-9_-]{35}/,
  /\bya29\.[A-Za-z0-9_-]{20}/,
  /\bGOCSPX-[A-Za-z0-9_-]{20}/,
  // Stripe
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16}/,
  /\bwhsec_[A-Za-z0-9+/=]{24}/,
  // npm
  /\bnpm_[A-Za-z0-9]{36}/,
  // JWT, from the dot before its second part
  /(?<=[A-Za-z0-9_-]{10})\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8}/,
  /-----BEGIN (?:[A-Z0-9]{1,12} ){0,4}PRIVATE KEY/
] as const

export function findToken(content: string): Hit | null {
  const hits = TOKEN_PATTERNS.flatMap((pattern) => {
    const match = pattern.exec(content)
    return match ? [{ index: match.index, value: match[0] }] : []
  })
  return hits.toSorted((a, b) => a.index - b.index)[0] ?? null
}
