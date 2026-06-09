import { GameState, Action } from './types';
import { rebuildState } from './state';
import { 
  generateInitialHypotheses, 
  filterHypothesesByVisibleCards, 
  filterByDeclaredEnvido,
  filterByLessThanEnvido,
  applyBayesianUpdate, 
  OpponentProfile, 
  printInferenceDebug 
} from './inference';
import { calculateEnvidoPoints } from './rules';
import { calculateExpectedValues, ActionEV } from './ev';
import { cardToString } from './parser';

export interface Recommendation {
  bestAction: Action;
  confidence: number; // winRate as percentage e.g. 84
  ev: number;
  allActions: ActionEV[];
  debugText: string;
}

export function getRecommendation(
  history: string[],
  opponentProfile: OpponentProfile = 'normal',
  numSimulations = 1000,
  debugMode = false
): Recommendation {
  // 1. Rebuild GameState
  const state = rebuildState(history);

  // 2. Generate initial hypotheses based on player's cards
  let hypotheses = generateInitialHypotheses(state.myHand);

  // 3. Replay opponent's actions to filter and update hypotheses
  // Filter by cards played and reweight using Bayesian updates for cantos
  for (const action of state.actionHistory) {
    if (action.player === 'opponent') {
      if (action.type === 'play' && action.card) {
        hypotheses = filterHypothesesByVisibleCards(hypotheses, state.playedCardsOpponent);
      } else if (action.type === 'envido' && action.bid) {
        hypotheses = applyBayesianUpdate(hypotheses, 'envido', action.bid, opponentProfile);
      } else if (action.type === 'truco' && action.bid) {
        hypotheses = applyBayesianUpdate(hypotheses, 'truco', action.bid, opponentProfile);
      } else if (action.type === 'opponent_points' && action.points !== undefined) {
        if (action.points === -1) {
          const playerPoints = calculateEnvidoPoints(state.myHand);
          hypotheses = filterByLessThanEnvido(hypotheses, playerPoints);
        } else {
          hypotheses = filterByDeclaredEnvido(hypotheses, action.points);
        }
      }
    }
  }

  // 4. Calculate EV for all legal actions
  const actionEVs = calculateExpectedValues(state, hypotheses, opponentProfile, numSimulations);

  if (actionEVs.length === 0) {
    throw new Error('No legal actions available');
  }

  // 5. Select the action with the highest Expected Value
  actionEVs.sort((a, b) => b.ev - a.ev);
  const best = actionEVs[0];

  // Generate debug info if active
  let debugText = '';
  if (debugMode) {
    debugText += printInferenceDebug(hypotheses);
    debugText += `\n--- MODO DEBUG DECISIONES ---\n`;
    for (const item of actionEVs) {
      let actStr = '';
      if (item.action.type === 'play' && item.action.card) {
        actStr = cardToString(item.action.card);
      } else if (item.action.bid) {
        actStr = item.action.bid;
      }
      debugText += `EV(${actStr}) = ${item.ev.toFixed(2)} (WinRate: ${(item.winRate * 100).toFixed(0)}%)\n`;
    }
  }

  return {
    bestAction: best.action,
    confidence: Math.round(best.winRate * 100),
    ev: best.ev,
    allActions: actionEVs,
    debugText
  };
}
