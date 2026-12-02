import { getModelById } from './prompts'

export type AiProfileCard = {
  userId: string
  name: string
  role: string
  avatarUrl: string
  bannerUrl: string | null
  handle: string
  statusText: string
  bio: string
  accentColor: string
  profileBadges: string[]
  favoriteGames: string[]
  badge: 'AI'
}

type AiProfileTemplate = Omit<AiProfileCard, 'userId' | 'name'> & {
  name: string
}

const AI_PROFILES: Record<string, AiProfileTemplate> = {
  anthropic: {
    name: 'Claude AI',
    role: 'AI',
    avatarUrl: '/ai.png',
    bannerUrl: null,
    handle: 'claude-sonnet',
    statusText: 'Careful reasoning, writing, code review, and technical planning.',
    bio: 'Claude is best when the community needs patient explanations, thoughtful writing help, complex code review, or a calm second brain for big decisions.',
    accentColor: '#d97757',
    profileBadges: ['Technical', 'Reasoning', 'Writing', 'Code Review'],
    favoriteGames: ['Architecture puzzles', 'Debugging quests', 'Long-form planning'],
    badge: 'AI',
  },
  openai: {
    name: 'ChatGPT AI',
    role: 'AI',
    avatarUrl: '/ai.png',
    bannerUrl: null,
    handle: 'chatgpt',
    statusText: 'Fast general help, creative ideas, explanations, and everyday problem solving.',
    bio: 'ChatGPT is the flexible all-rounder: useful for brainstorming, homework help, coding support, summaries, images/media planning, and turning rough thoughts into clear next steps.',
    accentColor: '#10a37f',
    profileBadges: ['All-rounder', 'Creative', 'Tutor', 'Builder'],
    favoriteGames: ['Idea sprints', 'Study quests', 'Creative mode'],
    badge: 'AI',
  },
  xai: {
    name: 'Grok AI',
    role: 'AI',
    avatarUrl: '/ai.png',
    bannerUrl: null,
    handle: 'grok',
    statusText: 'Direct answers, current-events reasoning, and truth-seeking debate.',
    bio: 'Grok is tuned for punchier exploration, strong opinions, quick comparisons, and digging into what is likely true when a question has competing angles.',
    accentColor: '#7c3aed',
    profileBadges: ['Truth Seeking', 'Debate', 'Quick Takes', 'Research'],
    favoriteGames: ['Hot takes', 'Fact hunts', 'Strategy debates'],
    badge: 'AI',
  },
  xaiVision: {
    name: 'Grok Vision AI',
    role: 'AI',
    avatarUrl: '/ai.png',
    bannerUrl: null,
    handle: 'grok-vision',
    statusText: 'Image-aware reasoning, visual analysis, and multimodal help.',
    bio: 'Grok Vision is the image-forward assistant for screenshots, photos, visual troubleshooting, design critique, and understanding what is happening in a picture.',
    accentColor: '#4f46e5',
    profileBadges: ['Vision', 'Screenshots', 'Design', 'Multimodal'],
    favoriteGames: ['Spot the issue', 'Image detective', 'Visual QA'],
    badge: 'AI',
  },
}

export function getAiProfileCard(modelId: string): AiProfileCard {
  const model = getModelById(modelId)
  const lower = modelId.toLowerCase()
  const template = model?.provider === 'anthropic'
    ? AI_PROFILES.anthropic
    : model?.provider === 'openai'
      ? AI_PROFILES.openai
      : lower.includes('vision') || lower.includes('reasoning')
        ? AI_PROFILES.xaiVision
        : AI_PROFILES.xai

  return {
    ...template,
    userId: `ai:${modelId}`,
  }
}
