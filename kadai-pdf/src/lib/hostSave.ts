/** Claude のアーティファクトとして開いたときの保存手段。通常のWebサイトでは常に null。 */
export interface HostSave {
  save(request: { filename: string; data: Blob }): Promise<unknown>
}

interface ClaudeHost {
  use(name: 'downloads'): Promise<HostSave | null>
}

const host = (window as unknown as { claude?: ClaudeHost }).claude
/** この環境では <a download> が動かないため、専用の保存機能を使う */
export const isHosted = import.meta.env.MODE === 'artifact'
export const hostSave: Promise<HostSave | null> = isHosted && host ? host.use('downloads').catch(() => null) : Promise.resolve(null)

/** 保存する。失敗したときだけ、利用者に見せる文を返す。 */
export async function saveViaHost(blob: Blob, filename: string): Promise<string> {
  const downloads = await hostSave
  if (!downloads) return 'この画面では保存できません。claude.ai をブラウザで開いて試してください。'
  try {
    await downloads.save({ filename, data: blob })
    return ''
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code === 'declined') return '保存を取り消しました。'
    if (code === 'rate_limited') return '少し待ってから、もう一度押してください。'
    return 'この画面では保存できませんでした。claude.ai をブラウザで開いて試してください。'
  }
}
