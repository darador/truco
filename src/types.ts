export type Suit = 'e' | 'b' | 'o' | 'c'; // espadas, bastos, oros, copas

export interface Card {
  suit: Suit;
  value: number; // 1-7, 10-12
}

export type Player = 'player' | 'opponent';

export type EnvidoActionType = 'e' | 're' | 'fe' | 'q' | 'wq'; // envido, real envido, falta envido, quiero, no quiero
export type TrucoActionType = 't' | 'rt' | 'v4' | 'q' | 'wq'; // truco, retruco, vale cuatro, quiero, no quiero

export interface Action {
  player: Player;
  type: 'play' | 'envido' | 'truco' | 'score_update' | 'fold' | 'opponent_points';
  card?: Card;
  bid?: EnvidoActionType | TrucoActionType | 'm';
  points?: number;
  score?: { player: number; opponent: number };
}

export interface Trick {
  playerCard: Card | null;
  opponentCard: Card | null;
  winner: Player | 'tie' | null;
}

export interface EnvidoState {
  history: { player: Player; action: EnvidoActionType }[];
  active: boolean;
  resolved: boolean;
  pointsWon: number;
  winner: Player | null;
  playerPoints: number | null;
  opponentPoints: number | null;
}

export interface TrucoState {
  history: { player: Player; action: TrucoActionType }[];
  currentValue: number; // 1, 2, 3, or 4
  turnOwner: Player | 'any'; // Who can shout next (e.g. if player shouted truco, opponent has turnOwner to RT)
  resolved: boolean; // true if someone folded (wq)
  winner: Player | null;
}

export interface GameState {
  scorePlayer: number;      // Overall game score
  scoreOpponent: number;    // Overall game score
  position: 'mano' | 'pie'; // Player's position (mano starts, pie is dealer)
  myHand: Card[];           // Player's 3 starting cards
  playedCardsPlayer: Card[];
  playedCardsOpponent: Card[];
  tricks: Trick[];
  envidoState: EnvidoState;
  trucoState: TrucoState;
  currentTurn: Player;
  actionHistory: Action[];
  handEnded: boolean;
  handWinner: Player | null;
  handPointsWon: number;
  opponentFullHand?: Card[];
}
