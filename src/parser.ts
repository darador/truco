import { Card, Suit } from './types';

// Map aliases (ae -> 1e, ab -> 1b, ao -> 1o, ac -> 1c)
export function normalizeCardToken(token: string): string {
  const t = token.trim().toLowerCase();
  if (t === 'ae') return '1e';
  if (t === 'ab') return '1b';
  if (t === 'ao') return '1o';
  if (t === 'ac') return '1c';
  return t;
}

export function parseCard(token: string): Card | null {
  const norm = normalizeCardToken(token);
  const match = norm.match(/^(\d+)([e|b|o|c])$/);
  if (!match) return null;
  
  const value = parseInt(match[1], 10);
  const suit = match[2] as Suit;
  
  // Valid Truco cards are 1-7, 10-12
  if ((value >= 1 && value <= 7) || (value >= 10 && value <= 12)) {
    return { suit, value };
  }
  return null;
}

export function cardToString(card: Card): string {
  if (card.value === 1) {
    // We can output normal form, but let's keep it consistent
    return `${card.value}${card.suit}`;
  }
  return `${card.value}${card.suit}`;
}

export interface SetupCommand {
  type: 'setup';
  cards: Card[];
  position: 'mano' | 'pie';
}

export interface ActionCommand {
  type: 'action';
  token: string; // can be card string or bid e.g. '3b', 'e', 'q', etc.
}

export interface ScoreCommand {
  type: 'score';
  player: number;
  opponent: number;
}

export interface InvalidCommand {
  type: 'invalid';
  reason: string;
}

export type ParsedCommand = SetupCommand | ActionCommand | ScoreCommand | InvalidCommand;

export function parseLine(line: string): ParsedCommand {
  const clean = line.trim().toLowerCase();
  if (!clean) {
    return { type: 'invalid', reason: 'Empty command' };
  }

  // Check for score update: s:X-Y
  const scoreMatch = clean.match(/^s:(\d+)-(\d+)$/);
  if (scoreMatch) {
    return {
      type: 'score',
      player: parseInt(scoreMatch[1], 10),
      opponent: parseInt(scoreMatch[2], 10)
    };
  }

  const tokens = clean.split(/\s+/);

  // Check if it's a hand setup command: 3 cards, optionally followed by 'p'
  // e.g. "ae 7o 3b" or "ae 7o 3b p"
  if (tokens.length === 3 || (tokens.length === 4 && tokens[3] === 'p')) {
    const cards: Card[] = [];
    for (let i = 0; i < 3; i++) {
      const c = parseCard(tokens[i]);
      if (!c) {
        // Not a card setup, maybe it's multiple commands? Let's check.
        break;
      }
      cards.push(c);
    }
    if (cards.length === 3) {
      const isPie = tokens.length === 4 && tokens[3] === 'p';
      return {
        type: 'setup',
        cards,
        position: isPie ? 'pie' : 'mano'
      };
    }
  }

  // Otherwise, it must be a single action command (play card or shout bid)
  if (tokens.length === 1) {
    const token = tokens[0];
    return {
      type: 'action',
      token: normalizeCardToken(token)
    };
  }

  return { type: 'invalid', reason: 'Unrecognized line format' };
}
