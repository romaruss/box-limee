import { LIMEE_APP_URL } from './app';

export interface ToolDefinition {
  to: string;
  emoji: string;
  title: string;
  description: string;
  color: string;
  requiresClass?: boolean;
  external?: boolean;
}

export const TOOLS: ToolDefinition[] = [
  {
    to: '/estrazione-nomi',
    emoji: '🎲',
    title: 'Estrazione nomi',
    description: 'Sorteggia un alunno con ruota, slot machine o carte mescolate.',
    color: 'from-fun-pink to-fun-purple',
    requiresClass: true,
  },
  {
    to: '/timer',
    emoji: '⏱️',
    title: 'Timer di classe',
    description: 'Imposta il tempo e scegli tra anello, clessidra o razzo.',
    color: 'from-fun-teal to-brand-500',
  },
  {
    to: LIMEE_APP_URL,
    emoji: '🖍️',
    title: 'Lavagna interattiva',
    description: 'Apri Limee: disegna, scrivi e organizza lezioni su pagine infinite.',
    color: 'from-fun-amber to-fun-pink',
    external: true,
  },
];
