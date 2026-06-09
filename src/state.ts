import { 
  Card, Player, Action, GameState, Trick, 
  EnvidoState, TrucoState, EnvidoActionType, TrucoActionType 
} from './types';
import { parseCard, parseLine, ParsedCommand } from './parser';
import { compareCards, determineHandWinner, calculateEnvidoPoints } from './rules';

export function createInitialState(
  myHand: Card[], 
  position: 'mano' | 'pie', 
  score = { player: 0, opponent: 0 }
): GameState {
  const isMano = position === 'mano';
  
  return {
    scorePlayer: score.player,
    scoreOpponent: score.opponent,
    position,
    myHand,
    playedCardsPlayer: [],
    playedCardsOpponent: [],
    tricks: [
      { playerCard: null, opponentCard: null, winner: null },
      { playerCard: null, opponentCard: null, winner: null },
      { playerCard: null, opponentCard: null, winner: null }
    ],
    envidoState: {
      history: [],
      active: false,
      resolved: false,
      pointsWon: 0,
      winner: null,
      playerPoints: null,
      opponentPoints: null
    },
    trucoState: {
      history: [],
      currentValue: 1,
      turnOwner: 'any',
      resolved: false,
      winner: null
    },
    currentTurn: isMano ? 'player' : 'opponent',
    actionHistory: [],
    handEnded: false,
    handWinner: null,
    handPointsWon: 0
  };
}

// Helper to check if a player has played a card in the first Baza
function hasPlayedAnyCard(state: GameState, p: Player): boolean {
  if (p === 'player') return state.playedCardsPlayer.length > 0;
  return state.playedCardsOpponent.length > 0;
}

// Find current active trick index (0, 1, or 2)
export function getActiveTrickIndex(state: GameState): number {
  for (let i = 0; i < 3; i++) {
    if (state.tricks[i].winner === null && (state.tricks[i].playerCard === null || state.tricks[i].opponentCard === null)) {
      return i;
    }
  }
  return 2; // Default to last
}

// Who played first in the current trick
export function getFirstPlayerOfTrick(state: GameState, trickIndex: number): Player | null {
  const trick = state.tricks[trickIndex];
  if (!trick) return null;
  if (trick.playerCard && !trick.opponentCard) return 'player';
  if (trick.opponentCard && !trick.playerCard) return 'opponent';
  
  // If both played, we look at who played first.
  // We can look at actionHistory to see which 'play' occurred first in this trick.
  const plays = state.actionHistory.filter(a => a.type === 'play');
  
  // For trick 0: the first play overall
  // For trick 1: the 3rd play overall
  // For trick 2: the 5th play overall
  const playIndex = trickIndex * 2;
  if (plays[playIndex]) {
    return plays[playIndex].player;
  }
  return null;
}

// Resolve Envido points when accepted or refused
export function resolveEnvidoScore(state: GameState, isQuiero: boolean): { winner: Player; points: number } {
  const history = state.envidoState.history.map(h => h.action);
  
  // Refused points
  if (!isQuiero) {
    const challenges = history.filter(a => a !== 'q' && a !== 'wq');
    let points = 1;
    if (challenges.length === 2) {
      if (challenges[0] === 'e') points = 2;
      else if (challenges[0] === 're') points = 3;
    } else if (challenges.length === 3) {
      if (challenges.includes('e') && challenges.includes('re')) points = 5;
      else points = 4;
    }
    return { winner: getOppositePlayer(state.currentTurn), points };
  }

  // Accepted points
  let acceptedVal = 2;
  // Let's count points:
  // e -> q = 2
  // e -> e -> q = 4
  // e -> re -> q = 5
  // re -> q = 3
  // fe -> q = points needed to win
  if (history.includes('fe')) {
    const maxScore = Math.max(state.scorePlayer, state.scoreOpponent);
    acceptedVal = 15 - maxScore;
    if (acceptedVal <= 0) acceptedVal = 1; // Safeguard
  } else {
    let val = 0;
    for (const action of history) {
      if (action === 'e') val += 2;
      if (action === 're') val += 3;
    }
    acceptedVal = val;
  }

  // Determine the winner:
  // If opponentFullHand is provided (during simulation), calculate and compare actual points.
  let winner: Player = 'player';
  if (state.opponentFullHand) {
    const playerPoints = calculateEnvidoPoints(state.myHand);
    const oppPoints = calculateEnvidoPoints(state.opponentFullHand);
    if (playerPoints > oppPoints) {
      winner = 'player';
    } else if (playerPoints < oppPoints) {
      winner = 'opponent';
    } else {
      // Tie goes to the player in 'mano' position
      winner = state.position === 'mano' ? 'player' : 'opponent';
    }
  }

  return { winner, points: acceptedVal }; // Will be corrected by engine or user later
}

export function getOppositePlayer(player: Player): Player {
  return player === 'player' ? 'opponent' : 'player';
}

// Applica una acción al GameState y retorna el nuevo estado
export function applyAction(state: GameState, action: Action): GameState {
  const newState = {
    ...state,
    tricks: state.tricks.map(t => ({ ...t })),
    playedCardsPlayer: [...state.playedCardsPlayer],
    playedCardsOpponent: [...state.playedCardsOpponent],
    envidoState: { ...state.envidoState, history: [...state.envidoState.history] },
    trucoState: { ...state.trucoState, history: [...state.trucoState.history] },
    actionHistory: [...state.actionHistory, action]
  };

  const actor = action.player;
  const target = getOppositePlayer(actor);

  if (action.type === 'score_update' && action.score) {
    newState.scorePlayer = action.score.player;
    newState.scoreOpponent = action.score.opponent;
    return newState;
  }

  if (action.type === 'play' && action.card) {
    const trickIdx = getActiveTrickIndex(newState);
    const trick = newState.tricks[trickIdx];

    if (actor === 'player') {
      trick.playerCard = action.card;
      newState.playedCardsPlayer.push(action.card);
    } else {
      trick.opponentCard = action.card;
      newState.playedCardsOpponent.push(action.card);
    }

    // Resolve trick if both played
    if (trick.playerCard && trick.opponentCard) {
      const res = compareCards(trick.playerCard, trick.opponentCard);
      if (res === 'c1') {
        trick.winner = 'player';
        newState.currentTurn = 'player';
      } else if (res === 'c2') {
        trick.winner = 'opponent';
        newState.currentTurn = 'opponent';
      } else {
        trick.winner = 'tie';
        // Tied trick: turn goes to the one who went first in this trick
        const first = getFirstPlayerOfTrick(newState, trickIdx);
        newState.currentTurn = first || 'player';
      }

      // Check if hand ended
      const handWinner = determineHandWinner(newState.tricks, newState.position);
      if (handWinner) {
        newState.handEnded = true;
        newState.handWinner = handWinner;
        newState.handPointsWon = newState.trucoState.currentValue;
        
        // Update score
        if (handWinner === 'player') newState.scorePlayer += newState.handPointsWon;
        else newState.scoreOpponent += newState.handPointsWon;
      } else {
        // If 3 tricks played and no winner yet (extremely rare triple parda with hand/pie logic not triggered?)
        if (trickIdx === 2) {
          newState.handEnded = true;
          newState.handWinner = newState.position === 'mano' ? 'player' : 'opponent';
          newState.handPointsWon = newState.trucoState.currentValue;
          if (newState.handWinner === 'player') newState.scorePlayer += newState.handPointsWon;
          else newState.scoreOpponent += newState.handPointsWon;
        }
      }
    } else {
      // Only one card played: turn goes to the other player
      newState.currentTurn = target;
    }
  }

  if (action.type === 'envido' && action.bid) {
    const bid = action.bid as EnvidoActionType;
    newState.envidoState.history.push({ player: actor, action: bid });
    
    if (bid === 'q' || bid === 'wq') {
      newState.envidoState.active = false;
      newState.envidoState.resolved = true;
      
      const isQuiero = bid === 'q';
      const { winner, points } = resolveEnvidoScore(newState, isQuiero);
      newState.envidoState.pointsWon = points;
      newState.envidoState.winner = winner;
      
      // Update global score
      if (winner === 'player') newState.scorePlayer += points;
      else newState.scoreOpponent += points;
      
      // Return turn to whoever was playing/speaking before the Envido chain.
      // Envido always happens in Baza 1. The turn goes back to the player whose turn it was to play.
      // In Baza 1: if nobody played a card, the mano player's turn.
      // If mano played a card, it is the pie player's turn to play (they can shout envido first).
      if (newState.playedCardsPlayer.length === 0 && newState.playedCardsOpponent.length === 0) {
        newState.currentTurn = newState.position === 'mano' ? 'player' : 'opponent';
      } else if (newState.playedCardsPlayer.length > newState.playedCardsOpponent.length) {
        newState.currentTurn = 'opponent';
      } else {
        newState.currentTurn = 'player';
      }
    } else {
      newState.envidoState.active = true;
      newState.currentTurn = target; // Response required
    }
  }

  if (action.type === 'truco' && action.bid) {
    const bid = action.bid as TrucoActionType;
    newState.trucoState.history.push({ player: actor, action: bid });

    if (bid === 'q') {
      // Truco values: Truco = 2, Retruco = 3, Vale Cuatro = 4
      const lastCanto = newState.trucoState.history
        .filter(h => h.action !== 'q' && h.action !== 'wq')
        .pop()?.action;

      if (lastCanto === 't') newState.trucoState.currentValue = 2;
      else if (lastCanto === 'rt') newState.trucoState.currentValue = 3;
      else if (lastCanto === 'v4') newState.trucoState.currentValue = 4;

      newState.trucoState.turnOwner = actor; // The player who accepted gives the turn owner of bidding back to the other
      
      // Return turn to whoever was about to play a card when Truco was shouted
      // The person who had the turn to play plays.
      // If A plays a card, B cants Truco. A says Quiero. Then it is B's turn to play a card.
      const trickIdx = getActiveTrickIndex(newState);
      const trick = newState.tricks[trickIdx];
      if (trick.playerCard && !trick.opponentCard) {
        newState.currentTurn = 'opponent';
      } else if (trick.opponentCard && !trick.playerCard) {
        newState.currentTurn = 'player';
      } else {
        // If shouted before any card is played in the trick
        // Whoever's turn it was to play starts
        // We can look at who has less cards in the trick
        // If it's a new trick, the winner of the previous trick plays.
        if (trickIdx === 0) {
          newState.currentTurn = newState.position === 'mano' ? 'player' : 'opponent';
        } else {
          newState.currentTurn = newState.tricks[trickIdx - 1].winner === 'player' ? 'player' : 'opponent';
        }
      }
    } else if (bid === 'wq') {
      newState.trucoState.resolved = true;
      newState.trucoState.winner = target;
      newState.handEnded = true;
      newState.handWinner = target;
      
      // Points won is the value before this last unanswered bid
      const lastCantoIdx = newState.trucoState.history.findIndex(h => h.action !== 'q' && h.action !== 'wq' && h.player === target);
      // If it was just "truco" -> 1 point.
      // If it was "retruco" -> 2 points.
      // If it was "vale cuatro" -> 3 points.
      const cantos = newState.trucoState.history.filter(h => h.action !== 'q' && h.action !== 'wq');
      let val = 1;
      if (cantos.length === 2) val = 2; // truco -> retruco -> wq
      if (cantos.length === 3) val = 3; // truco -> retruco -> vale cuatro -> wq

      newState.handPointsWon = val;
      if (target === 'player') newState.scorePlayer += val;
      else newState.scoreOpponent += val;
    } else {
      // Challenger (t, rt, v4)
      newState.currentTurn = target; // Response required
    }
  }

  if (action.type === 'fold') {
    newState.trucoState.resolved = true;
    newState.trucoState.winner = target;
    newState.handEnded = true;
    newState.handWinner = target;
    
    const val = state.trucoState.currentValue;
    newState.handPointsWon = val;
    if (target === 'player') newState.scorePlayer += val;
    else newState.scoreOpponent += val;
    return newState;
  }

  if (action.type === 'opponent_points' && action.points !== undefined) {
    newState.envidoState.opponentPoints = action.points;
    const playerPoints = calculateEnvidoPoints(newState.myHand);
    
    let winner: Player = 'player';
    if (action.points === -1) {
      winner = 'player';
    } else {
      if (playerPoints > action.points) {
        winner = 'player';
      } else if (playerPoints < action.points) {
        winner = 'opponent';
      } else {
        winner = newState.position === 'mano' ? 'player' : 'opponent';
      }
    }

    const oldWinner = state.envidoState.winner;
    if (oldWinner !== winner) {
      const points = newState.envidoState.pointsWon;
      if (oldWinner === 'player') newState.scorePlayer -= points;
      if (oldWinner === 'opponent') newState.scoreOpponent -= points;

      if (winner === 'player') newState.scorePlayer += points;
      if (winner === 'opponent') newState.scoreOpponent += points;

      newState.envidoState.winner = winner;
    }
    return newState;
  }

  return newState;
}

// Rebuild state from command/token history
export function rebuildState(lines: string[]): GameState {
  let state: GameState | null = null;
  let score = { player: 0, opponent: 0 };

  for (const line of lines) {
    const cmd = parseLine(line);
    if (cmd.type === 'invalid') continue;

    if (cmd.type === 'score') {
      score = { player: cmd.player, opponent: cmd.opponent };
      if (state) {
        state.scorePlayer = score.player;
        state.scoreOpponent = score.opponent;
      }
      continue;
    }

    if (cmd.type === 'setup') {
      if (state) {
        score = { player: state.scorePlayer, opponent: state.scoreOpponent };
      }
      state = createInitialState(cmd.cards, cmd.position, score);
      continue;
    }

    if (cmd.type === 'action' && state) {
      const token = cmd.token;
      
      // Determine if token is a card or a bid
      const card = parseCard(token);
      if (card) {
        state = applyAction(state, {
          player: state.currentTurn,
          type: 'play',
          card
        });
      } else if (['e', 're', 'fe'].includes(token)) {
        state = applyAction(state, {
          player: state.currentTurn,
          type: 'envido',
          bid: token as EnvidoActionType
        });
      } else if (['t', 'rt', 'v4'].includes(token)) {
        state = applyAction(state, {
          player: state.currentTurn,
          type: 'truco',
          bid: token as TrucoActionType
        });
      } else if (['q', 'wq'].includes(token)) {
        if (state.envidoState.active) {
          state = applyAction(state, {
            player: state.currentTurn,
            type: 'envido',
            bid: token as EnvidoActionType
          });
        } else {
          state = applyAction(state, {
            player: state.currentTurn,
            type: 'truco',
            bid: token as TrucoActionType
          });
        }
      } else if (token === 'm') {
        state = applyAction(state, {
          player: state.currentTurn,
          type: 'fold',
          bid: 'm'
        });
      } else if (['b', 'buenas', 'sb'].includes(token)) {
        state = applyAction(state, {
          player: 'opponent',
          type: 'opponent_points',
          points: -1
        });
      } else if (/^\d+$/.test(token)) {
        state = applyAction(state, {
          player: 'opponent',
          type: 'opponent_points',
          points: parseInt(token, 10)
        });
      }
    }
  }

  if (!state) {
    // Return a dummy state if no setup command was processed yet
    state = createInitialState([], 'mano', score);
  }

  return state;
}
