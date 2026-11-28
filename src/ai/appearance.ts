import config from '@/theme/config.json';

export interface AiAppearance {
  fontSize: number;
  font: string;
  spoilerFree: boolean;
}

export const defaultAiAppearance: AiAppearance = {
  fontSize: config.ai.fontSize,
  font: config.ai.defaultFont,
  spoilerFree: true,
};
