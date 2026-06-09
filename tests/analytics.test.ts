import { analyzeGameplay } from '../src/analytics';
import { RecordedHand } from '../src/db';
import { Card } from '../src/types';

describe('Analytics Engine Module', () => {
  const dummyHand: Card[] = [
    { suit: 'e', value: 1 },
    { suit: 'e', value: 2 },
    { suit: 'e', value: 3 }
  ];

  test('should return empty analytics when hand history is empty', () => {
    const res = analyzeGameplay([]);
    expect(res.totalHands).toBe(0);
    expect(res.winRate).toBe(0);
    expect(res.profile.tags).toContain('Sin Perfil');
  });

  test('should compute correct general win rate and position stats', () => {
    const mockHands: RecordedHand[] = [
      {
        id: '1',
        gameId: 'g1',
        timestamp: new Date().toISOString(),
        initialScore: { player: 0, opponent: 0 },
        position: 'mano',
        myHand: dummyHand,
        opponentPoints: null,
        playedCardsPlayer: [],
        playedCardsOpponent: [],
        envidoHistory: [],
        trucoHistory: [],
        winner: 'player', // win
        pointsWon: 1,
        recommendations: []
      },
      {
        id: '2',
        gameId: 'g1',
        timestamp: new Date().toISOString(),
        initialScore: { player: 1, opponent: 0 },
        position: 'pie',
        myHand: dummyHand,
        opponentPoints: null,
        playedCardsPlayer: [],
        playedCardsOpponent: [],
        envidoHistory: [],
        trucoHistory: [],
        winner: 'opponent', // loss
        pointsWon: 1,
        recommendations: []
      }
    ];

    const stats = analyzeGameplay(mockHands);

    expect(stats.totalHands).toBe(2);
    expect(stats.winRate).toBe(50);
    expect(stats.wins).toBe(1);
    expect(stats.losses).toBe(1);
    expect(stats.winRateAsMano).toBe(100);
    expect(stats.winRateAsPie).toBe(0);
  });

  test('should identify aggressive bidding habits', () => {
    const mockHands: RecordedHand[] = Array.from({ length: 5 }, (_, i) => ({
      id: String(i),
      gameId: 'g1',
      timestamp: new Date().toISOString(),
      initialScore: { player: 0, opponent: 0 },
      position: 'mano',
      myHand: dummyHand,
      opponentPoints: null,
      playedCardsPlayer: [],
      playedCardsOpponent: [],
      envidoHistory: [],
      trucoHistory: [
        { player: 'player', action: 't' }, // Truco shouted by us
        { player: 'opponent', action: 'rt' },
        { player: 'player', action: 'v4' }, // Vale 4 shouted by us
        { player: 'opponent', action: 'q' } // accepted
      ],
      winner: 'player',
      pointsWon: 4,
      recommendations: []
    }));

    const stats = analyzeGameplay(mockHands);

    expect(stats.shoutFreqs.truco).toBe(100);
    expect(stats.shoutFreqs.vale4).toBe(100);
    expect(stats.profile.agresivo).toBeGreaterThan(60);
    expect(stats.profile.tags).toContain('Agresivo');
  });

  test('should detect high bluffing frequency', () => {
    // Weak cards (sum of truco weights is low, e.g. 4e, 5e, 6e which weight 1+2+3 = 6)
    const weakHand: Card[] = [
      { suit: 'e', value: 4 },
      { suit: 'e', value: 5 },
      { suit: 'e', value: 6 }
    ];

    const mockHands: RecordedHand[] = [
      {
        id: '1',
        gameId: 'g1',
        timestamp: new Date().toISOString(),
        initialScore: { player: 0, opponent: 0 },
        position: 'mano',
        myHand: weakHand, // 20 + 6 + 5 = 31 of envido (so strong envido but weak truco)
        opponentPoints: null,
        playedCardsPlayer: [],
        playedCardsOpponent: [],
        envidoHistory: [],
        trucoHistory: [
          { player: 'player', action: 't' } // Shouted Truco with weak cards
        ],
        winner: 'opponent',
        pointsWon: 1,
        recommendations: []
      }
    ];

    const stats = analyzeGameplay(mockHands);

    expect(stats.bluffTelemetry.trucoBluffs).toBe(1);
    expect(stats.profile.bluffero).toBeGreaterThan(0);
  });
});
