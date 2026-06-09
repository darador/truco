import { Card, Player, Action, GameState, EnvidoActionType, TrucoActionType } from './types';
import { Hypothesis, areCardsEqual } from './inference';
import { getTrucoWeight, calculateEnvidoPoints, compareCards } from './rules';
import { applyAction, getActiveTrickIndex, getOppositePlayer } from './state';

export function sampleHypothesis(hypotheses: Hypothesis[]): Hypothesis {
  const r = Math.random();
  let cumulative = 0;
  for (const h of hypotheses) {
    cumulative += h.probability;
    if (r <= cumulative) {
      return h;
    }
  }
  return hypotheses[hypotheses.length - 1];
}

// Get the remaining cards in hand for a player in a game state
export function getRemainingCards(state: GameState, player: Player, fullHand: Card[]): Card[] {
  const played = player === 'player' ? state.playedCardsPlayer : state.playedCardsOpponent;
  return fullHand.filter(hc => !played.some(pc => areCardsEqual(hc, pc)));
}

// Rollout policy for playing a card
export function chooseCardToPlay(
  remainingCards: Card[], 
  opponentPlayedCard: Card | null, 
  epsilon = 0.1
): Card {
  if (remainingCards.length === 1) return remainingCards[0];

  const sorted = [...remainingCards].sort((a, b) => getTrucoWeight(a) - getTrucoWeight(b));

  if (opponentPlayedCard) {
    // We are second. Try to find the lowest card that beats the opponent's card.
    const oppWeight = getTrucoWeight(opponentPlayedCard);
    const winningCards = sorted.filter(c => getTrucoWeight(c) > oppWeight);

    if (winningCards.length > 0) {
      // Play the lowest winning card with probability 1 - epsilon
      if (Math.random() > epsilon) {
        return winningCards[0];
      }
    }
    // Else play the lowest card (discard)
    return sorted[0];
  } else {
    // We are first. Play highest card or intermediate card
    if (Math.random() > epsilon) {
      return sorted[sorted.length - 1]; // Play highest
    }
    return sorted[0]; // Play lowest
  }
}

// Decide Envido Quiero/No Quiero
export function decideEnvido(envidoPoints: number, profile: 'conservador' | 'normal' | 'agresivo'): 'q' | 'wq' {
  let thresholdQuiero = 26;
  if (profile === 'conservador') thresholdQuiero = 28;
  if (profile === 'agresivo') thresholdQuiero = 23;

  if (envidoPoints >= thresholdQuiero) return 'q';
  if (envidoPoints >= thresholdQuiero - 2 && Math.random() < 0.4) return 'q';
  return 'wq';
}

// Decide Truco Quiero/No Quiero
export function decideTruco(
  remainingCards: Card[], 
  profile: 'conservador' | 'normal' | 'agresivo'
): 'q' | 'wq' {
  const avgStrength = remainingCards.reduce((acc, c) => acc + getTrucoWeight(c), 0) / remainingCards.length;
  let threshold = 7.5;
  if (profile === 'conservador') threshold = 9.0;
  if (profile === 'agresivo') threshold = 6.0;

  if (avgStrength >= threshold) return 'q';
  if (avgStrength >= threshold - 1.5 && Math.random() < 0.3) return 'q';
  return 'wq';
}

// Run a single rollout starting from a game state and playing until the hand ends
export function runSingleRollout(
  initialState: GameState,
  opponentFullHand: Card[],
  opponentProfile: 'conservador' | 'normal' | 'agresivo' = 'normal',
  epsilon = 0.1
): number {
  let state = { ...initialState };
  
  // Keep simulating actions until the round ends
  while (!state.handEnded) {
    const actor = state.currentTurn;
    const actorFullHand = actor === 'player' ? state.myHand : opponentFullHand;
    const actorProfile = actor === 'player' ? 'normal' : opponentProfile;
    const actorRemaining = getRemainingCards(state, actor, actorFullHand);
    
    if (actorRemaining.length === 0) {
      // Safety break to prevent infinite loops if something goes wrong
      break;
    }

    const opposite = getOppositePlayer(actor);
    const trickIdx = getActiveTrickIndex(state);
    const trick = state.tricks[trickIdx];

    // Case 1: Answer to Envido Canto
    if (state.envidoState.active) {
      const actorPoints = calculateEnvidoPoints(actorFullHand);
      const answer = decideEnvido(actorPoints, actorProfile);
      state = applyAction(state, {
        player: actor,
        type: 'envido',
        bid: answer
      });
      continue;
    }

    // Case 2: Answer to Truco Canto
    const lastTrucoCanto = state.trucoState.history.length > 0 ? 
      state.trucoState.history[state.trucoState.history.length - 1] : null;
    
    const isTrucoChallenged = lastTrucoCanto && 
      lastTrucoCanto.player === opposite && 
      ['t', 'rt', 'v4'].includes(lastTrucoCanto.action);

    const isTrucoAccepted = lastTrucoCanto && lastTrucoCanto.action === 'q';

    // If there is a pending Truco challenge we must answer
    if (isTrucoChallenged && state.trucoState.history.filter(h => h.action === 'q' || h.action === 'wq').length < 
        state.trucoState.history.filter(h => ['t', 'rt', 'v4'].includes(h.action)).length) {
      const answer = decideTruco(actorRemaining, actorProfile);
      state = applyAction(state, {
        player: actor,
        type: 'truco',
        bid: answer
      });
      continue;
    }

    // Try Envido if we are in trick 0, envido not resolved, and Truco has not closed it
    const hasTrucoBids = state.trucoState.history.length > 0;
    const isRespondingToTruco = hasTrucoBids && 
      ['t', 'rt', 'v4'].includes(state.trucoState.history[state.trucoState.history.length - 1].action) &&
      state.trucoState.history[state.trucoState.history.length - 1].player === opposite;

    if (trickIdx === 0 && !state.envidoState.resolved && !state.envidoState.active && (!hasTrucoBids || isRespondingToTruco)) {
      const actorPoints = calculateEnvidoPoints(actorFullHand);
      let envidoThreshold = 27;
      if (actorProfile === 'conservador') envidoThreshold = 29;
      if (actorProfile === 'agresivo') envidoThreshold = 24;

      if (actorPoints >= envidoThreshold && Math.random() < 0.7) {
        state = applyAction(state, {
          player: actor,
          type: 'envido',
          bid: state.envidoState.history.length === 0 ? 'e' : 're'
        });
        continue;
      }
    }

    // Try Truco shout if card strength is high and no active truco shouting
    const hasActiveTrucoShout = state.trucoState.history.some(h => ['t', 'rt', 'v4'].includes(h.action)) && 
      !state.trucoState.history.some(h => h.action === 'wq');
    
    if (!hasActiveTrucoShout) {
      const avgStrength = actorRemaining.reduce((acc, c) => acc + getTrucoWeight(c), 0) / actorRemaining.length;
      let trucoThreshold = 10;
      if (actorProfile === 'conservador') trucoThreshold = 12;
      if (actorProfile === 'agresivo') trucoThreshold = 8;

      if (avgStrength >= trucoThreshold && Math.random() < 0.5) {
        state = applyAction(state, {
          player: actor,
          type: 'truco',
          bid: 't'
        });
        continue;
      }
    }

    // Case 4: Play card
    const oppCard = actor === 'player' ? trick.opponentCard : trick.playerCard;
    const card = chooseCardToPlay(actorRemaining, oppCard, epsilon);
    state = applyAction(state, {
      player: actor,
      type: 'play',
      card
    });
  }

  // The score change for the player (player's net points won minus lost)
  return (state.scorePlayer - initialState.scorePlayer) - (state.scoreOpponent - initialState.scoreOpponent);
}

export interface EVResult {
  ev: number;
  winRate: number;
}

// Monte Carlo tree simulator: runs N simulations for a candidate action
export function simulateActionEV(
  initialState: GameState,
  action: Action,
  hypotheses: Hypothesis[],
  opponentProfile: 'conservador' | 'normal' | 'agresivo' = 'normal',
  numSimulations = 1000
): EVResult {
  // Filter active hypotheses
  const activeHypotheses = hypotheses.filter(h => h.probability > 0.000001);
  if (activeHypotheses.length === 0) {
    return { ev: 0, winRate: 0 };
  }

  let totalScore = 0;
  let wins = 0;

  for (let i = 0; i < numSimulations; i++) {
    const oppHyp = sampleHypothesis(activeHypotheses);
    
    // Inject the simulated opponent hand into the initial state before applying the action
    const stateWithOpponentHand = {
      ...initialState,
      opponentFullHand: oppHyp.cards
    };

    const nextState = applyAction(stateWithOpponentHand, action);
    const instantDiff = (nextState.scorePlayer - stateWithOpponentHand.scorePlayer) - (nextState.scoreOpponent - stateWithOpponentHand.scoreOpponent);

    if (nextState.handEnded) {
      totalScore += instantDiff;
      if (instantDiff > 0) wins++;
      continue;
    }

    const rolloutDiff = runSingleRollout(nextState, oppHyp.cards, opponentProfile);
    const totalDiff = instantDiff + rolloutDiff;
    totalScore += totalDiff;
    if (totalDiff > 0) wins++;
  }

  return {
    ev: totalScore / numSimulations,
    winRate: wins / numSimulations
  };
}
