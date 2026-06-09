import { Card, Player, Action, GameState, EnvidoActionType, TrucoActionType } from './types';
import { Hypothesis } from './inference';
import { simulateActionEV, getRemainingCards } from './simulator';
import { getActiveTrickIndex, getOppositePlayer } from './state';

export interface ActionEV {
  action: Action;
  ev: number;
  winRate: number;
}

// Get all legal actions for the current player in the given state
export function getLegalActions(state: GameState): Action[] {
  if (state.handEnded) return [];

  const actor = state.currentTurn;
  const actions: Action[] = [];

  // Case 1: Active Envido challenge response
  if (state.envidoState.active) {
    actions.push({ player: actor, type: 'envido', bid: 'q' });
    actions.push({ player: actor, type: 'envido', bid: 'wq' });

    // Counter challenges
    const history = state.envidoState.history.map(h => h.action);
    const lastBid = history[history.length - 1];
    
    if (lastBid === 'e') {
      actions.push({ player: actor, type: 'envido', bid: 're' });
      actions.push({ player: actor, type: 'envido', bid: 'fe' });
    } else if (lastBid === 're') {
      actions.push({ player: actor, type: 'envido', bid: 'fe' });
    }
    return actions;
  }

  // Case 2: Active Truco challenge response
  const lastTrucoCanto = state.trucoState.history.length > 0 ? 
    state.trucoState.history[state.trucoState.history.length - 1] : null;
  const isTrucoChallenged = lastTrucoCanto && 
    lastTrucoCanto.player === getOppositePlayer(actor) && 
    ['t', 'rt', 'v4'].includes(lastTrucoCanto.action);

  if (isTrucoChallenged && state.trucoState.history.filter(h => h.action === 'q' || h.action === 'wq').length < 
      state.trucoState.history.filter(h => ['t', 'rt', 'v4'].includes(h.action)).length) {
    
    actions.push({ player: actor, type: 'truco', bid: 'q' });
    actions.push({ player: actor, type: 'truco', bid: 'wq' });

    const lastAction = lastTrucoCanto!.action;
    if (lastAction === 't') {
      actions.push({ player: actor, type: 'truco', bid: 'rt' });
    } else if (lastAction === 'rt') {
      actions.push({ player: actor, type: 'truco', bid: 'v4' });
    }

    // Envido can be shouted as a counter-proposal to Truco if it is still open
    const trickIdx = getActiveTrickIndex(state);
    const playerPlayed = actor === 'player' ? state.playedCardsPlayer.length : state.playedCardsOpponent.length;
    if (trickIdx === 0 && !state.envidoState.resolved && playerPlayed === 0) {
      if (state.envidoState.history.length === 0) {
        actions.push({ player: actor, type: 'envido', bid: 'e' });
        actions.push({ player: actor, type: 'envido', bid: 're' });
        actions.push({ player: actor, type: 'envido', bid: 'fe' });
      }
    }

    return actions;
  }

  // Case 3: Standard play (play card or launch offensive bids)
  // 3.1 Play card
  const remaining = getRemainingCards(state, actor, actor === 'player' ? state.myHand : []);
  // Note: Opponent remaining cards are unknown in the game state, but we only calculate EV for 'player'
  if (actor === 'player') {
    for (const card of remaining) {
      actions.push({ player: actor, type: 'play', card });
    }
  }

  // 3.2 Envido shouts (only if envido not resolved, first trick, player has not played a card yet, and Truco has not closed it)
  const trickIdx = getActiveTrickIndex(state);
  const playerPlayed = actor === 'player' ? state.playedCardsPlayer.length : state.playedCardsOpponent.length;
  
  const hasTrucoBids = state.trucoState.history.length > 0;
  const isRespondingToTruco = hasTrucoBids && 
    ['t', 'rt', 'v4'].includes(state.trucoState.history[state.trucoState.history.length - 1].action) &&
    state.trucoState.history[state.trucoState.history.length - 1].player === getOppositePlayer(actor);

  if (trickIdx === 0 && !state.envidoState.resolved && playerPlayed === 0 && (!hasTrucoBids || isRespondingToTruco)) {
    if (state.envidoState.history.length === 0) {
      actions.push({ player: actor, type: 'envido', bid: 'e' });
      actions.push({ player: actor, type: 'envido', bid: 're' });
      actions.push({ player: actor, type: 'envido', bid: 'fe' });
    }
  }

  // 3.3 Truco shouts
  const cantos = state.trucoState.history.filter(h => ['t', 'rt', 'v4'].includes(h.action));
  const isResolved = state.trucoState.resolved;

  if (!isResolved) {
    if (cantos.length === 0) {
      actions.push({ player: actor, type: 'truco', bid: 't' });
    } else {
      const lastAccept = state.trucoState.history.filter(h => h.action === 'q').pop();
      const lastBidder = cantos[cantos.length - 1].player;
      
      // We can revirar if the oponente shouted the last bid and we accepted it (turnOwner handles this)
      if (lastBidder !== actor && (state.trucoState.turnOwner === actor || state.trucoState.turnOwner === 'any')) {
        if (cantos.length === 1) {
          actions.push({ player: actor, type: 'truco', bid: 'rt' });
        } else if (cantos.length === 2) {
          actions.push({ player: actor, type: 'truco', bid: 'v4' });
        }
      }
    }
  }

  return actions;
}

// Expected Value Engine: computes EV for each legal action
export function calculateExpectedValues(
  state: GameState,
  hypotheses: Hypothesis[],
  opponentProfile: 'conservador' | 'normal' | 'agresivo' = 'normal',
  numSimulations = 1000
): ActionEV[] {
  const legal = getLegalActions(state);
  
  return legal.map(action => {
    const res = simulateActionEV(state, action, hypotheses, opponentProfile, numSimulations);
    return { action, ev: res.ev, winRate: res.winRate };
  });
}
