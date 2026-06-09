import { parseLine, parseCard } from '../src/parser';
import { getTrucoWeight, calculateEnvidoPoints, compareCards, determineHandWinner } from '../src/rules';
import { createInitialState, rebuildState, applyAction } from '../src/state';
import { Card } from '../src/types';

describe('Parser Module', () => {
  test('should parse card tokens and normalise aliases', () => {
    expect(parseCard('ae')).toEqual({ suit: 'e', value: 1 });
    expect(parseCard('1e')).toEqual({ suit: 'e', value: 1 });
    expect(parseCard('ab')).toEqual({ suit: 'b', value: 1 });
    expect(parseCard('ao')).toEqual({ suit: 'o', value: 1 });
    expect(parseCard('ac')).toEqual({ suit: 'c', value: 1 });
    expect(parseCard('7o')).toEqual({ suit: 'o', value: 7 });
    expect(parseCard('12c')).toEqual({ suit: 'c', value: 12 });
    expect(parseCard('13c')).toBeNull(); // Invalid nominal value
  });

  test('should parse lines correctly', () => {
    // Score update
    expect(parseLine('s:24-20')).toEqual({ type: 'score', player: 24, opponent: 20 });
    
    // Hand setup as mano
    expect(parseLine('ae 7o 3b')).toEqual({
      type: 'setup',
      cards: [
        { suit: 'e', value: 1 },
        { suit: 'o', value: 7 },
        { suit: 'b', value: 3 }
      ],
      position: 'mano'
    });

    // Hand setup as pie
    expect(parseLine('ae 7o 3b p')).toEqual({
      type: 'setup',
      cards: [
        { suit: 'e', value: 1 },
        { suit: 'o', value: 7 },
        { suit: 'b', value: 3 }
      ],
      position: 'pie'
    });

    // Simple actions
    expect(parseLine('e')).toEqual({ type: 'action', token: 'e' });
    expect(parseLine('3b')).toEqual({ type: 'action', token: '3b' });
  });
});

describe('RulesEngine Module', () => {
  test('should get correct truco card weights', () => {
    // 1e (14) > 1b (13) > 7e (12) > 7o (11) > 3 (10) > 2 (9) > 1f (8) > 12 (7) ... > 4 (1)
    const w_1e = getTrucoWeight({ suit: 'e', value: 1 });
    const w_1b = getTrucoWeight({ suit: 'b', value: 1 });
    const w_7e = getTrucoWeight({ suit: 'e', value: 7 });
    const w_7o = getTrucoWeight({ suit: 'o', value: 7 });
    const w_3b = getTrucoWeight({ suit: 'b', value: 3 });
    const w_2b = getTrucoWeight({ suit: 'b', value: 2 });
    const w_1o = getTrucoWeight({ suit: 'o', value: 1 });
    const w_12c = getTrucoWeight({ suit: 'c', value: 12 });
    const w_7c = getTrucoWeight({ suit: 'c', value: 7 });
    const w_4c = getTrucoWeight({ suit: 'c', value: 4 });

    expect(w_1e).toBe(14);
    expect(w_1b).toBe(13);
    expect(w_7e).toBe(12);
    expect(w_7o).toBe(11);
    expect(w_3b).toBe(10);
    expect(w_2b).toBe(9);
    expect(w_1o).toBe(8);
    expect(w_12c).toBe(7);
    expect(w_7c).toBe(4);
    expect(w_4c).toBe(1);

    expect(w_1e).toBeGreaterThan(w_1b);
    expect(w_1b).toBeGreaterThan(w_7e);
    expect(w_7e).toBeGreaterThan(w_7o);
    expect(w_7o).toBeGreaterThan(w_3b);
    expect(w_3b).toBeGreaterThan(w_2b);
    expect(w_2b).toBeGreaterThan(w_1o);
    expect(w_1o).toBeGreaterThan(w_12c);
    expect(w_12c).toBeGreaterThan(w_7c);
    expect(w_7c).toBeGreaterThan(w_4c);
  });

  test('should calculate envido points correctly', () => {
    // 1e, 7e, 3b (Same suit: 1e and 7e -> 1 + 7 + 20 = 28)
    const cards1: Card[] = [
      { suit: 'e', value: 1 },
      { suit: 'e', value: 7 },
      { suit: 'b', value: 3 }
    ];
    expect(calculateEnvidoPoints(cards1)).toBe(28);

    // 11e, 12e, 3b (Same suit: 11e and 12e -> 0 + 0 + 20 = 20)
    const cards2: Card[] = [
      { suit: 'e', value: 11 },
      { suit: 'e', value: 12 },
      { suit: 'b', value: 3 }
    ];
    expect(calculateEnvidoPoints(cards2)).toBe(20);

    // 1e, 2b, 3o (All different suits -> highest card is 3 -> 3)
    const cards3: Card[] = [
      { suit: 'e', value: 1 },
      { suit: 'b', value: 2 },
      { suit: 'o', value: 3 }
    ];
    expect(calculateEnvidoPoints(cards3)).toBe(3);

    // 7e, 5e, 6e (All same suit -> best pair is 7 + 6 + 20 = 33)
    const cards4: Card[] = [
      { suit: 'e', value: 7 },
      { suit: 'e', value: 5 },
      { suit: 'e', value: 6 }
    ];
    expect(calculateEnvidoPoints(cards4)).toBe(33);
  });

  test('should determine correct hand winner', () => {
    // Player wins 1st and 2nd
    expect(determineHandWinner([{ winner: 'player' }, { winner: 'player' }, { winner: null }], 'mano')).toBe('player');
    
    // Player wins 1st, Opponent wins 2nd, Player wins 3rd
    expect(determineHandWinner([{ winner: 'player' }, { winner: 'opponent' }, { winner: 'player' }], 'mano')).toBe('player');

    // Trick 1 tie (parda), Trick 2 Player wins -> Player wins hand
    expect(determineHandWinner([{ winner: 'tie' }, { winner: 'player' }, { winner: null }], 'mano')).toBe('player');

    // Trick 1 tie, Trick 2 tie, Trick 3 Opponent wins -> Opponent wins hand
    expect(determineHandWinner([{ winner: 'tie' }, { winner: 'tie' }, { winner: 'opponent' }], 'mano')).toBe('opponent');

    // Trick 1 tie, Trick 2 tie, Trick 3 tie -> mano wins
    expect(determineHandWinner([{ winner: 'tie' }, { winner: 'tie' }, { winner: 'tie' }], 'mano')).toBe('player');
    expect(determineHandWinner([{ winner: 'tie' }, { winner: 'tie' }, { winner: 'tie' }], 'pie')).toBe('opponent');
  });
});

describe('GameState Module', () => {
  test('should rebuild state from action lines and play tricks correctly', () => {
    const history = [
      'ae 7o 3b', // mano
      '3b',      // player plays 3b
      '1c',      // opponent plays 1c
      '7o',      // player plays 7o (won trick 0 with 3b, so player plays first in trick 1)
      '2o'       // opponent plays 2o
    ];

    const state = rebuildState(history);
    
    // Check trick 0: player played 3b, opponent played 1c.
    // Weight: 3b is 10, 1c is 8. Player wins trick 0.
    expect(state.tricks[0].playerCard).toEqual({ suit: 'b', value: 3 });
    expect(state.tricks[0].opponentCard).toEqual({ suit: 'c', value: 1 });
    expect(state.tricks[0].winner).toBe('player');

    // Check trick 1: player played 7o (weight 11), opponent played 2o (weight 9). Player wins trick 1.
    expect(state.tricks[1].playerCard).toEqual({ suit: 'o', value: 7 });
    expect(state.tricks[1].opponentCard).toEqual({ suit: 'o', value: 2 });
    expect(state.tricks[1].winner).toBe('player');

    // Hand should end because player won 2 bazas
    expect(state.handEnded).toBe(true);
    expect(state.handWinner).toBe('player');
    expect(state.scorePlayer).toBe(1); // 1 point since Truco wasn't shouted
  });

  test('should handle Envido and Truco flows correctly in rebuildState', () => {
    const history = [
      'ae 7o 3b',
      'e',  // Player shouts envido
      're', // Opponent counters with real envido
      'wq', // Player declines (no quiero)
      '3b', // Baza 1 starts: Player plays 3b
      't',  // Opponent shouts Truco
      'q',  // Player says Quiero
      '1c'  // Opponent plays 1c
    ];

    const state = rebuildState(history);

    // Envido: e -> re -> wq. Opponent won 2 points (since player declined re, value is prior bid e = 2).
    expect(state.envidoState.resolved).toBe(true);
    expect(state.envidoState.winner).toBe('opponent');
    expect(state.envidoState.pointsWon).toBe(2);
    expect(state.scoreOpponent).toBe(2);

    // Truco: opponent shouted t, player said q. Value is 2.
    expect(state.trucoState.currentValue).toBe(2);
    expect(state.trucoState.resolved).toBe(false);

    // Next turn should be Player to play a card for Trick 1 (once Trick 0 is resolved).
    // Wait! Trick 0: Player played 3b, Opponent played 1c.
    // Trick 0 is complete. 3b (10) beats 1c (8). Player wins Trick 0.
    expect(state.tricks[0].winner).toBe('player');
    // So the turn goes back to the player to lead Trick 1.
    expect(state.currentTurn).toBe('player');
  });

  test('should carry over scores across multiple hands', () => {
    const history = [
      'ae 7o 3b', // player is mano
      '3b', '1c', '7o', '2o', // player wins 1st & 2nd baza. Player wins hand (1 pt)
      'ab 7o 3b p' // new hand setup
    ];
    const state = rebuildState(history);
    expect(state.scorePlayer).toBe(1);
    expect(state.scoreOpponent).toBe(0);
  });

  test('should handle folding (m) and terminate hand early', () => {
    const history = [
      'ae 7o 3b',
      '3b',
      'm' // opponent folds (irse al mazo)
    ];
    const state = rebuildState(history);
    expect(state.handEnded).toBe(true);
    expect(state.handWinner).toBe('player');
    expect(state.scorePlayer).toBe(1);
  });

  test('should correct Envido winner when opponent points are declared', () => {
    const history = [
      '1b 7b 7o p', // player is pie, player envido points is 28
      'e',          // opponent (mano) cants envido
      're',         // player (pie) cants real envido (autoplayed/rebuilt)
      'q',          // opponent wants real envido
      '33'          // opponent declares 33 points (so opponent wins envido)
    ];
    const state = rebuildState(history);
    // Since opponent has 33 points and player has 28 points, opponent wins envido (worth 5 points)
    expect(state.envidoState.winner).toBe('opponent');
    expect(state.scoreOpponent).toBe(5);
    expect(state.scorePlayer).toBe(0);
  });
});
