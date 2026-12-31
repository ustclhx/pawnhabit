import { mediaTaskHoldSweeper } from '@pawnhabit/ai'
import type { TemplateConfig } from '@pawnhabit/config'

export const holdSweepers = [
  {
    refType: 'ai_task',
    create(template: TemplateConfig) {
      if (template.plugins.media && (template.ai.image || template.ai.video))
        return mediaTaskHoldSweeper()
    },
  },
] as const
