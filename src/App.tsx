import React, { useState, useMemo } from 'react';
import { rebuildState } from './state';
import { getRecommendation } from './advisor';
import { cardToString, parseCard } from './parser';
import { Card, Player, Suit, EnvidoActionType, TrucoActionType, Action } from './types';
import { calculateEnvidoPoints, getTrucoWeight } from './rules';
import { getAggregatedDistribution, printInferenceDebug, generateInitialHypotheses, filterHypothesesByVisibleCards, filterByDeclaredEnvido, filterByLessThanEnvido, applyBayesianUpdate } from './inference';
import { getActiveTrickIndex } from './state';
import { calculateExpectedValues, getLegalActions } from './ev';
import { TrucoDB, RecordedHand, RecordedRecommendation } from './db';
import { analyzeGameplay } from './analytics';

// Helper to get full deck
const SUITS: Suit[] = ['e', 'b', 'o', 'c'];
const VALUES = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];
const FULL_DECK: Card[] = [];
for (const suit of SUITS) {
  for (const value of VALUES) {
    FULL_DECK.push({ suit, value });
  }
}

export default function App() {
  const [history, setHistory] = useState<string[]>([]);
  const [profile, setProfile] = useState<'conservador' | 'normal' | 'agresivo'>('normal');
  const [debugMode, setDebugMode] = useState<boolean>(true); // default to true as debugging is the primary goal
  const [simulations, setSimulations] = useState<number>(1000);
  const [manualScorePlayer, setManualScorePlayer] = useState<string>('0');
  const [manualScoreOpponent, setManualScoreOpponent] = useState<string>('0');
  const [autoplay, setAutoplay] = useState<boolean>(false);

  // Card selector state for setup
  const [setupSelectedCards, setSetupSelectedCards] = useState<Card[]>([]);
  const [setupPosition, setSetupPosition] = useState<'mano' | 'pie'>('mano');

  // State to show rival card selector modal
  const [showRivalCardSelector, setShowRivalCardSelector] = useState<boolean>(false);

  // Tab control
  const [activeTab, setActiveTab] = useState<'game' | 'analytics'>('game');

  // Game Persistence States
  const [gameId, setGameId] = useState<string>(() => `game_${Date.now()}`);
  const [recordedHands, setRecordedHands] = useState<RecordedHand[]>([]);
  const [currentRecommendations, setCurrentRecommendations] = useState<RecordedRecommendation[]>([]);
  const [pendingRecommendation, setPendingRecommendation] = useState<Omit<RecordedRecommendation, 'actionTaken'> | null>(null);
  const [handInitialScore, setHandInitialScore] = useState<{ player: number; opponent: number }>({ player: 0, opponent: 0 });
  const [handSaved, setHandSaved] = useState<boolean>(false);

  // Load recorded hands on mount
  React.useEffect(() => {
    TrucoDB.getAllHands().then(hands => {
      setRecordedHands(hands);
    }).catch(err => console.error("Error fetching hands:", err));
  }, []);


  // Parse state and generate recommendations
  const gameState = useMemo(() => {
    try {
      return rebuildState(history);
    } catch (err) {
      console.error(err);
      return null;
    }
  }, [history]);

  // Check envido state for point declaration request
  const isWaitingForEnvidoPoints = useMemo(() => {
    if (!gameState) return false;
    const envidoHistory = gameState.envidoState.history.map(h => h.action);
    const envidoAccepted = envidoHistory.includes('q');
    return envidoAccepted && gameState.envidoState.opponentPoints === null;
  }, [gameState]);

  // Compute analytics data from history
  const analyticsData = useMemo(() => {
    return analyzeGameplay(recordedHands);
  }, [recordedHands]);

  const legalActions = useMemo(() => {

    if (!gameState) return [];
    try {
      return getLegalActions(gameState);
    } catch (err) {
      console.error(err);
      return [];
    }
  }, [gameState]);

  const isActionLegal = (type: string, bid?: string, card?: Card) => {
    return legalActions.some(la => {
      if (la.type !== type) return false;
      if (bid && la.bid !== bid) return false;
      if (card && la.card) {
        return la.card.suit === card.suit && la.card.value === card.value;
      }
      return true;
    });
  };

  const formatActionFriendly = (action: Action) => {
    if (action.type === 'play' && action.card) {
      return `Jugar ${action.card.value}${getSuitSymbol(action.card.suit)}`;
    }
    switch (action.bid) {
      case 'e': return 'Cantar Envido';
      case 're': return 'Cantar Real Envido';
      case 'fe': return 'Cantar Falta Envido';
      case 't': return 'Cantar Truco';
      case 'rt': return 'Cantar Retruco';
      case 'v4': return 'Cantar Vale Cuatro';
      case 'q': return 'Aceptar (Quiero)';
      case 'wq': return 'Rechazar (No Quiero)';
      case 'm': return 'Ir al Mazo';
      default: return action.bid || 'Desconocido';
    }
  };

  const recommendation = useMemo(() => {
    if (!gameState || gameState.myHand.length === 0 || gameState.handEnded || gameState.currentTurn !== 'player') {
      return null;
    }
    // Don't show recommendation if waiting for envido points resolution
    const envidoHistory = gameState.envidoState.history.map(h => h.action);
    const envidoAccepted = envidoHistory.includes('q');
    if (envidoAccepted && gameState.envidoState.opponentPoints === null) {
      return null;
    }

    try {
      return getRecommendation(history, profile, simulations, true);
    } catch (err) {
      console.error(err);
      return null;
    }
  }, [gameState, history, profile, simulations]);

  // Compute active hypotheses for debug panel
  const hypothesesInfo = useMemo(() => {
    if (!gameState || gameState.myHand.length === 0) return null;
    let hyps = generateInitialHypotheses(gameState.myHand);
    for (const action of gameState.actionHistory) {
      if (action.player === 'opponent') {
        if (action.type === 'play' && action.card) {
          hyps = filterHypothesesByVisibleCards(hyps, gameState.playedCardsOpponent);
        } else if (action.type === 'envido' && action.bid) {
          hyps = applyBayesianUpdate(hyps, 'envido', action.bid, profile);
        } else if (action.type === 'truco' && action.bid) {
          hyps = applyBayesianUpdate(hyps, 'truco', action.bid, profile);
        } else if (action.type === 'opponent_points' && action.points !== undefined) {
          if (action.points === -1) {
            const playerPoints = calculateEnvidoPoints(gameState.myHand);
            hyps = filterByLessThanEnvido(hyps, playerPoints);
          } else {
            hyps = filterByDeclaredEnvido(hyps, action.points);
          }
        }
      }
    }
    const active = hyps.filter(h => h.probability > 0.000001);
    const dists = getAggregatedDistribution(hyps);
    return {
      total: hyps.length,
      activeCount: active.length,
      dists
    };
  }, [gameState, profile]);

  // Add token to history
  const pushToken = (token: string) => {
    // Telemetry: match user action with the pending recommendation
    if (pendingRecommendation && pendingRecommendation.historyState.length === history.length) {
      setCurrentRecommendations(prev => [
        ...prev,
        {
          ...pendingRecommendation,
          actionTaken: token
        }
      ]);
      setPendingRecommendation(null);
    }
    setHistory(prev => [...prev, token]);
  };

  // Setup a new hand
  const handleStartHand = () => {
    if (setupSelectedCards.length !== 3) return;
    const cardsStr = setupSelectedCards.map(c => cardToString(c)).join(' ');
    const posStr = setupPosition === 'pie' ? ' p' : '';
    const setupCommand = `${cardsStr}${posStr}`;

    // Record the score right before starting the hand
    setHandInitialScore({
      player: gameState ? gameState.scorePlayer : 0,
      opponent: gameState ? gameState.scoreOpponent : 0
    });
    setHandSaved(false);
    setCurrentRecommendations([]);
    setPendingRecommendation(null);

    pushToken(setupCommand);
    setSetupSelectedCards([]);
  };

  // Reset current match
  const handleResetMatch = () => {
    setHistory([]);
    setSetupSelectedCards([]);
    setGameId(`game_${Date.now()}`);
    setCurrentRecommendations([]);
    setPendingRecommendation(null);
    setHandSaved(false);
  };

  // Clear IndexedDB stats
  const handleClearStats = () => {
    if (window.confirm("¿Estás seguro de que deseas borrar todo el historial de partidas?")) {
      TrucoDB.clearAll().then(() => {
        return TrucoDB.getAllHands();
      }).then(hands => {
        setRecordedHands(hands);
      }).catch(err => console.error("Error clearing stats:", err));
    }
  };


  // Play recommended action (Autoplay)
  const handlePlayRecommended = () => {
    if (!recommendation) return;
    const best = recommendation.bestAction;
    let recStr = '';
    if (best.type === 'play' && best.card) {
      recStr = cardToString(best.card);
    } else if (best.bid) {
      recStr = best.bid;
    }
    if (recStr) {
      pushToken(recStr);
    }
  };

  // Override score manually
  const handleOverrideScore = () => {
    const p = parseInt(manualScorePlayer, 10);
    const o = parseInt(manualScoreOpponent, 10);
    if (!isNaN(p) && !isNaN(o)) {
      pushToken(`s:${p}-${o}`);
    }
  };

  // Undo last action
  const handleUndo = () => {
    // If we undo, also clear the last logged recommendation if any
    setCurrentRecommendations(prev => prev.slice(0, -1));
    setPendingRecommendation(null);
    setHistory(prev => prev.slice(0, -1));
  };

  // Effect to record recommendation when it becomes available
  React.useEffect(() => {
    if (!gameState || gameState.myHand.length === 0 || gameState.handEnded || gameState.currentTurn !== 'player') {
      setPendingRecommendation(null);
      return;
    }
    if (isWaitingForEnvidoPoints) {
      setPendingRecommendation(null);
      return;
    }
    if (recommendation) {
      const recAction = recommendation.bestAction.type === 'play' 
        ? cardToString(recommendation.bestAction.card!) 
        : recommendation.bestAction.bid!;
      
      setPendingRecommendation({
        historyState: [...history],
        recommendedAction: recAction,
        confidence: recommendation.confidence,
        ev: recommendation.ev
      });
    } else {
      setPendingRecommendation(null);
    }
  }, [recommendation, gameState?.currentTurn, isWaitingForEnvidoPoints, history.length]);

  // Effect to automatically save hand on completion
  React.useEffect(() => {
    if (gameState && gameState.handEnded && !handSaved) {
      const handId = `hand_${Date.now()}`;
      const recordedHand: RecordedHand = {
        id: handId,
        gameId,
        timestamp: new Date().toISOString(),
        initialScore: handInitialScore,
        position: gameState.position,
        myHand: gameState.myHand,
        opponentPoints: gameState.envidoState.opponentPoints,
        playedCardsPlayer: gameState.playedCardsPlayer,
        playedCardsOpponent: gameState.playedCardsOpponent,
        envidoHistory: gameState.envidoState.history,
        trucoHistory: gameState.trucoState.history,
        winner: gameState.handWinner,
        pointsWon: gameState.handPointsWon,
        recommendations: currentRecommendations
      };

      setHandSaved(true);
      TrucoDB.saveHand(recordedHand)
        .then(() => {
          return TrucoDB.getAllHands();
        })
        .then(hands => {
          setRecordedHands(hands);
        })
        .catch(err => console.error("Error saving hand:", err));
    }
  }, [gameState, handSaved, gameId, handInitialScore, currentRecommendations]);


  // Helper to check if a card is selected in setup picker
  const isCardSelectedInSetup = (card: Card) => {
    return setupSelectedCards.some(c => c.suit === card.suit && c.value === card.value);
  };

  // Toggle card in setup selection
  const toggleCardInSetup = (card: Card) => {
    if (isCardSelectedInSetup(card)) {
      setSetupSelectedCards(prev => prev.filter(c => !(c.suit === card.suit && c.value === card.value)));
    } else {
      if (setupSelectedCards.length < 3) {
        setSetupSelectedCards(prev => [...prev, card]);
      }
    }
  };

  // Get suit symbol
  const getSuitSymbol = (suit: Suit) => {
    switch (suit) {
      case 'e': return '⚔️'; // Espadas
      case 'b': return '🪵'; // Bastos
      case 'o': return '🪙'; // Oros
      case 'c': return '🏆'; // Copas
    }
  };

  const getSuitName = (suit: Suit) => {
    switch (suit) {
      case 'e': return 'Espadas';
      case 'b': return 'Bastos';
      case 'o': return 'Oros';
      case 'c': return 'Copas';
    }
  };

  // Calculate remaining cards that opponent could play
  const remainingOpponentCards = useMemo(() => {
    if (!gameState) return [];
    return FULL_DECK.filter(card => {
      // Not in player's hand
      const inPlayerHand = gameState.myHand.some(c => c.suit === card.suit && c.value === card.value);
      if (inPlayerHand) return false;
      // Not played by player
      const playedByPlayer = gameState.playedCardsPlayer.some(c => c.suit === card.suit && c.value === card.value);
      if (playedByPlayer) return false;
      // Not played by opponent
      const playedByOpponent = gameState.playedCardsOpponent.some(c => c.suit === card.suit && c.value === card.value);
      if (playedByOpponent) return false;
      return true;
    });
  }, [gameState]);



  // Autoplay effect: applies recommendation automatically if enabled
  React.useEffect(() => {
    if (!autoplay || !gameState || gameState.handEnded) return;
    if (gameState.currentTurn !== 'player') return;
    if (isWaitingForEnvidoPoints) return;
    if (!recommendation) return;

    const best = recommendation.bestAction;
    let recStr = '';
    if (best.type === 'play' && best.card) {
      recStr = cardToString(best.card);
    } else if (best.bid) {
      recStr = best.bid;
    }

    if (recStr) {
      const timer = setTimeout(() => {
        pushToken(recStr);
      }, 400);
      return () => clearTimeout(timer);
    }
  }, [gameState, recommendation, autoplay, isWaitingForEnvidoPoints]);

  return (
    <div className="app-container">
      <div className="header">
        <h1>TRUCO ARGENTINO - ADVISOR DE CONTROL</h1>
        <div style={{ display: 'flex', gap: '15px', alignItems: 'center' }}>
          <div>
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Simulaciones: </label>
            <select 
              value={simulations} 
              onChange={e => setSimulations(Number(e.target.value))}
              className="profile-select"
              style={{ padding: '3px 8px', fontSize: '0.8rem' }}
            >
              <option value={500}>500 (Rápido)</option>
              <option value={1000}>1000 (Normal)</option>
              <option value={5000}>5000 (Preciso)</option>
              <option value={10000}>10000 (Lento)</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Perfil Rival: </label>
            <select 
              value={profile} 
              onChange={e => setProfile(e.target.value as any)}
              className="profile-select"
              style={{ padding: '3px 8px', fontSize: '0.8rem' }}
            >
              <option value="conservador">Conservador</option>
              <option value="normal">Normal</option>
              <option value="agresivo">Agresivo</option>
            </select>
          </div>
          <label style={{ fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '5px', cursor: 'pointer', color: 'var(--text-main)', border: '1px solid var(--border)', padding: '3px 10px', borderRadius: '4px', backgroundColor: 'var(--bg-card)' }}>
            <input 
              type="checkbox" 
              checked={autoplay} 
              onChange={e => setAutoplay(e.target.checked)} 
            />
            Auto-jugar
          </label>
          <button 
            className={`btn ${debugMode ? 'btn-primary' : ''}`} 
            onClick={() => setDebugMode(!debugMode)}
            style={{ padding: '3px 10px', fontSize: '0.8rem' }}
          >
            DEBUG {debugMode ? 'ON' : 'OFF'}
          </button>
          <button 
            className="btn btn-danger" 
            onClick={handleResetMatch}
            style={{ padding: '3px 10px', fontSize: '0.8rem' }}
          >
            RESET PARTIDA
          </button>
        </div>
      </div>

      <div className="tab-navigation">
        <button 
          className={`tab-btn ${activeTab === 'game' ? 'active' : ''}`} 
          onClick={() => setActiveTab('game')}
        >
          Partida Activa
        </button>
        <button 
          className={`tab-btn ${activeTab === 'analytics' ? 'active' : ''}`} 
          onClick={() => setActiveTab('analytics')}
        >
          Análisis de Juego
        </button>
      </div>

      {activeTab === 'game' ? (
        <div className="main-layout">
          {/* COLUMNA 1: ESTADO DEL JUEGO */}
          <div className="column">
            <div className="column-header">Estado del Juego</div>
            <div className="column-content">
              {(!gameState || gameState.myHand.length === 0) ? (
                <div className="section-box" style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--text-muted)' }}>
                  No hay ninguna mano activa.<br />Usa el selector de la Columna 2 para iniciar una mano.
                </div>
              ) : (
                <>
                  <div className="section-box">
                    <h3>Mis Cartas</h3>
                    <div className="card-pill-container">
                      {gameState.myHand.map((card, idx) => {
                        const isPlayed = gameState.playedCardsPlayer.some(c => c.suit === card.suit && c.value === card.value);
                        return (
                          <div 
                            key={idx} 
                            className={`card-pill suit-${card.suit}`}
                            style={{ opacity: isPlayed ? 0.3 : 1, textDecoration: isPlayed ? 'line-through' : 'none' }}
                          >
                            {card.value}{getSuitSymbol(card.suit)}
                          </div>
                        );
                      })}
                    </div>
                    <div style={{ marginTop: '10px', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                      Tantos en mano: {calculateEnvidoPoints(gameState.myHand)}
                    </div>
                  </div>

                  <div className="section-box">
                    <h3>Info de la Mano</h3>
                    <div className="state-row">
                      <span className="state-label">Posición:</span>
                      <span className="state-val highlight">{gameState.position.toUpperCase()}</span>
                    </div>
                    <div className="state-row">
                      <span className="state-label">Turno actual:</span>
                      <span className={`state-val ${gameState.currentTurn === 'player' ? 'highlight' : ''}`}>
                        {gameState.currentTurn === 'player' ? 'NOSOTROS' : 'RIVAL'}
                      </span>
                    </div>
                    <div className="state-row">
                      <span className="state-label">Baza activa:</span>
                      <span className="state-val">{getActiveTrickIndex(gameState) + 1} de 3</span>
                    </div>
                    <div className="state-row">
                      <span className="state-label">Envido:</span>
                      <span className="state-val">
                        {gameState.envidoState.resolved 
                          ? `Resuelto (${gameState.envidoState.winner === 'player' ? 'Ganamos' : 'Perdimos'} +${gameState.envidoState.pointsWon})` 
                          : gameState.envidoState.active 
                          ? 'Cantado (esperando respuesta)' 
                          : 'Sin cantar'}
                      </span>
                    </div>
                    {gameState.envidoState.opponentPoints !== null && (
                      <div className="state-row">
                        <span className="state-label">Tantos rival:</span>
                        <span className="state-val">
                          {gameState.envidoState.opponentPoints === -1 ? 'Son Buenas' : gameState.envidoState.opponentPoints}
                        </span>
                      </div>
                    )}
                    <div className="state-row">
                      <span className="state-label">Truco:</span>
                      <span className="state-val">
                        {gameState.trucoState.currentValue === 1 ? 'Sin cantar' : `Vale ${gameState.trucoState.currentValue}`} 
                        {gameState.trucoState.resolved && ' (Resuelto)'}
                      </span>
                    </div>
                  </div>

                  <div className="section-box">
                    <h3>Marcador</h3>
                    <div className="state-row">
                      <span className="state-label">Nosotros:</span>
                      <span className="state-val">{gameState.scorePlayer}</span>
                    </div>
                    <div className="state-row">
                      <span className="state-label">Rival:</span>
                      <span className="state-val">{gameState.scoreOpponent}</span>
                    </div>
                  </div>

                  <div className="section-box" style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
                    <h3>Historial</h3>
                    <div className="history-log" style={{ flexGrow: 1 }}>
                      {history.map((cmd, i) => (
                        <div key={i} className="history-item system">
                          &gt; {cmd}
                        </div>
                      ))}
                    </div>
                    <button className="btn btn-danger" onClick={handleUndo} style={{ marginTop: '8px', padding: '4px' }} disabled={history.length === 0}>
                      Deshacer último comando
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* COLUMNA 2: ACCIONES */}
          <div className="column">
            <div className="column-header">Acciones del Juego</div>
            <div className="column-content">
              {/* SETUP DE NUEVA MANO */}
              {(!gameState || gameState.myHand.length === 0 || gameState.handEnded) && (
                <div className="section-box">
                  <h3>Iniciar Nueva Mano</h3>
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginBottom: '8px' }}>
                    Selecciona exactamente 3 cartas de tu mano:
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '15px' }}>
                    {SUITS.map(suit => (
                      <div key={suit} style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                        <div style={{ width: '80px', fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--text-muted)' }}>
                          {getSuitName(suit)}
                        </div>
                        <div style={{ display: 'flex', gap: '4px', flexGrow: 1 }}>
                          {VALUES.map(value => {
                            const card = { suit, value };
                            const isSelected = isCardSelectedInSetup(card);
                            return (
                              <button
                                key={value}
                                className={`btn ${isSelected ? 'btn-primary' : ''}`}
                                onClick={() => toggleCardInSetup(card)}
                                style={{ flexGrow: 1, padding: '6px 0', fontSize: '0.8rem', fontWeight: 'bold' }}
                              >
                                {value}{getSuitSymbol(suit)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="setup-form-row" style={{ marginBottom: '15px' }}>
                    <label style={{ fontSize: '0.9rem' }}>Posición inicial: </label>
                    <label>
                      <input 
                        type="radio" 
                        name="position" 
                        checked={setupPosition === 'mano'} 
                        onChange={() => setSetupPosition('mano')} 
                      /> Mano
                    </label>
                    <label>
                      <input 
                        type="radio" 
                        name="position" 
                        checked={setupPosition === 'pie'} 
                        onChange={() => setSetupPosition('pie')} 
                      /> Pie
                    </label>
                  </div>

                  <button 
                    className="btn btn-primary" 
                    onClick={handleStartHand} 
                    disabled={setupSelectedCards.length !== 3}
                    style={{ width: '100%', padding: '10px', fontWeight: 'bold' }}
                  >
                    Iniciar Mano (3 seleccionadas)
                  </button>
                </div>
              )}

              {gameState && gameState.myHand.length > 0 && !gameState.handEnded && (
                <>
                  {/* RESOLUCION DE ENVIDO */}
                  {isWaitingForEnvidoPoints && (
                    <div className="section-box" style={{ border: '1px solid var(--accent)', backgroundColor: 'rgba(255, 152, 0, 0.05)' }}>
                      <h3 style={{ color: 'var(--accent)' }}>¿Cuántos tantos tiene el rival?</h3>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' }}>
                        <button className="btn btn-accent" style={{ gridColumn: 'span 2' }} onClick={() => pushToken('b')}>
                          Son Buenas (b)
                        </button>
                        {Array.from({ length: 34 }, (_, idx) => {
                          const pts = idx;
                          return (
                            <button key={pts} className="btn" onClick={() => pushToken(String(pts))}>
                              {pts}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* ACCIONES DEL JUGADOR */}
                  {!isWaitingForEnvidoPoints && gameState.currentTurn === 'player' && (
                    <div className="section-box" style={{ borderColor: 'var(--primary)', backgroundColor: 'rgba(76, 175, 80, 0.03)' }}>
                      <h3 style={{ color: 'var(--primary)' }}>Tus Acciones Disponibles</h3>
                      
                      {recommendation && (
                        <button 
                          className="btn btn-primary" 
                          onClick={handlePlayRecommended}
                          style={{ width: '100%', padding: '12px', fontWeight: 'bold', fontSize: '1rem', marginBottom: '15px' }}
                        >
                          Confirmar: {formatActionFriendly(recommendation.bestAction)}
                        </button>
                      )}

                      <div style={{ marginBottom: '10px' }}>
                        <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '5px' }}>Jugar Carta:</div>
                        <div className="btn-grid-3">
                          {gameState.myHand.map((card, idx) => {
                            const isPlayed = gameState.playedCardsPlayer.some(c => c.suit === card.suit && c.value === card.value);
                            const cardStr = cardToString(card);
                            return (
                              <button 
                                key={idx} 
                                className={`btn suit-${card.suit}`} 
                                disabled={isPlayed}
                                onClick={() => pushToken(cardStr)}
                                style={{ fontWeight: 'bold', fontSize: '1rem' }}
                              >
                                {card.value}{getSuitSymbol(card.suit)}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="btn-grid">
                        <button className="btn btn-accent" onClick={() => pushToken('e')} disabled={!isActionLegal('envido', 'e')}>
                          Envido
                        </button>
                        <button className="btn btn-accent" onClick={() => pushToken('re')} disabled={!isActionLegal('envido', 're')}>
                          Real Envido
                        </button>
                        <button className="btn btn-accent" onClick={() => pushToken('fe')} disabled={!isActionLegal('envido', 'fe')}>
                          Falta Envido
                        </button>
                        <button className="btn btn-accent" onClick={() => pushToken('t')} disabled={!isActionLegal('truco', 't')}>
                          Truco
                        </button>
                        <button className="btn btn-accent" onClick={() => pushToken('rt')} disabled={!isActionLegal('truco', 'rt')}>
                          Retruco
                        </button>
                        <button className="btn btn-accent" onClick={() => pushToken('v4')} disabled={!isActionLegal('truco', 'v4')}>
                          Vale 4
                        </button>
                        <button className="btn btn-primary" onClick={() => pushToken('q')} disabled={!isActionLegal('envido', 'q') && !isActionLegal('truco', 'q')}>
                          Quiero
                        </button>
                        <button className="btn btn-danger" onClick={() => pushToken('wq')} disabled={!isActionLegal('envido', 'wq') && !isActionLegal('truco', 'wq')}>
                          No Quiero
                        </button>
                        <button className="btn btn-danger" onClick={() => pushToken('m')} style={{ gridColumn: 'span 2' }}>
                          Ir al Mazo
                        </button>
                      </div>
                    </div>
                  )}

                  {/* ACCIONES DEL RIVAL */}
                  {!isWaitingForEnvidoPoints && gameState.currentTurn === 'opponent' && (
                    <div className="section-box" style={{ borderColor: 'var(--accent)', backgroundColor: 'rgba(255, 152, 0, 0.03)' }}>
                      <h3 style={{ color: 'var(--accent)' }}>Registrar Acción del Rival</h3>
                      
                      <button 
                        className="btn btn-accent" 
                        onClick={() => setShowRivalCardSelector(true)}
                        style={{ width: '100%', padding: '10px', fontSize: '0.95rem', fontWeight: 'bold', marginBottom: '15px' }}
                      >
                        Rival Juega Carta...
                      </button>

                      <div className="btn-grid">
                        <button className="btn" onClick={() => pushToken('e')} disabled={!isActionLegal('envido', 'e')}>
                          Rival Envido
                        </button>
                        <button className="btn" onClick={() => pushToken('re')} disabled={!isActionLegal('envido', 're')}>
                          Rival Real Envido
                        </button>
                        <button className="btn" onClick={() => pushToken('fe')} disabled={!isActionLegal('envido', 'fe')}>
                          Rival Falta Envido
                        </button>
                        <button className="btn" onClick={() => pushToken('t')} disabled={!isActionLegal('truco', 't')}>
                          Rival Truco
                        </button>
                        <button className="btn" onClick={() => pushToken('rt')} disabled={!isActionLegal('truco', 'rt')}>
                          Rival Retruco
                        </button>
                        <button className="btn" onClick={() => pushToken('v4')} disabled={!isActionLegal('truco', 'v4')}>
                          Rival Vale 4
                        </button>
                        <button className="btn btn-primary" onClick={() => pushToken('q')} disabled={!isActionLegal('envido', 'q') && !isActionLegal('truco', 'q')}>
                          Rival Quiero
                        </button>
                        <button className="btn btn-danger" onClick={() => pushToken('wq')} disabled={!isActionLegal('envido', 'wq') && !isActionLegal('truco', 'wq')}>
                          Rival No Quiero
                        </button>
                        <button className="btn btn-danger" onClick={() => pushToken('m')} style={{ gridColumn: 'span 2' }}>
                          Rival al Mazo
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* EDICION DE MARCADOR GLOBAL MANUAL */}
              <div className="section-box">
                <h3>Corrección Manual Marcador</h3>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <input 
                    type="number" 
                    className="text-input" 
                    style={{ width: '60px', textAlign: 'center' }} 
                    value={manualScorePlayer}
                    onChange={e => setManualScorePlayer(e.target.value)}
                  />
                  <span style={{ color: 'var(--text-muted)' }}>a</span>
                  <input 
                    type="number" 
                    className="text-input" 
                    style={{ width: '60px', textAlign: 'center' }} 
                    value={manualScoreOpponent}
                    onChange={e => setManualScoreOpponent(e.target.value)}
                  />
                  <button className="btn btn-accent" onClick={handleOverrideScore} style={{ flexGrow: 1 }}>
                    Forzar Score (s:X-Y)
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* COLUMNA 3: RECOMENDACION / DEBBUG */}
          <div className="column">
            <div className="column-header">Análisis del Motor</div>
            <div className="column-content">
              {gameState && gameState.myHand.length > 0 && !gameState.handEnded ? (
                <>
                  {gameState.currentTurn === 'player' && recommendation ? (
                    <div className="recommendation-hero">
                      <div className="rec-title">Acción Recomendada</div>
                      <div className="rec-action" style={{ fontSize: '1.6rem', padding: '10px 0' }}>
                        {formatActionFriendly(recommendation.bestAction)}
                      </div>
                      <div className="rec-stats">
                        <div className="rec-stat-box">
                          <span className="rec-stat-val">{recommendation.confidence}%</span>
                          <span className="rec-stat-lbl">Confianza</span>
                        </div>
                        <div className="rec-stat-box">
                          <span className="rec-stat-val" style={{ color: recommendation.ev >= 0 ? 'var(--primary)' : 'var(--danger)' }}>
                            {recommendation.ev.toFixed(2)}
                          </span>
                          <span className="rec-stat-lbl">EV</span>
                        </div>
                        <div className="rec-stat-box">
                          <span className="rec-stat-val">
                            {recommendation.bestAction.type === 'play' 
                              ? `${(recommendation.confidence)}%` 
                              : `${recommendation.confidence}%`}
                          </span>
                          <span className="rec-stat-lbl">WinRate</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="section-box" style={{ textAlign: 'center', padding: '20px 10px', color: 'var(--text-muted)' }}>
                      {isWaitingForEnvidoPoints 
                        ? 'Esperando que declares los tantos del rival para estimar el valor esperado...' 
                        : 'Esperando que juegue el rival para calcular recomendaciones...'}
                    </div>
                  )}

                  {/* AREA DE DEBBUGING DE VALORES ESPERADOS */}
                  {debugMode && (
                    <div className="debug-panel">
                      <div className="section-box">
                        <h3>Comparación EV Candidatos</h3>
                        {recommendation ? (
                          <table className="debug-table">
                            <thead>
                              <tr>
                               <th>Acción</th>
                               <th>EV Esperado</th>
                               <th>Confianza/WR</th>
                              </tr>
                            </thead>
                            <tbody>
                              {recommendation.allActions.map((actEv, idx) => {
                                const actStr = formatActionFriendly(actEv.action);
                                const isBest = idx === 0;
                                return (
                                  <tr key={idx} className={isBest ? 'best' : ''}>
                                    <td>{actStr}</td>
                                    <td style={{ color: actEv.ev >= 0 ? '#81c784' : '#e57373' }}>
                                      {actEv.ev.toFixed(2)}
                                    </td>
                                    <td>{(actEv.winRate * 100).toFixed(0)}%</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        ) : (
                          <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            No hay recomendación activa para listar alternativas.
                          </div>
                        )}
                      </div>

                      {hypothesesInfo && (
                        <div className="section-box">
                          <h3>Estimaciones del Oponente</h3>
                          <div className="state-row" style={{ fontSize: '0.8rem', marginBottom: '10px' }}>
                            <span className="state-label">Manos compatibles:</span>
                            <span className="state-val highlight">{hypothesesInfo.activeCount} de {hypothesesInfo.total}</span>
                          </div>

                          <div style={{ marginBottom: '12px' }}>
                            <div style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--primary)', marginBottom: '5px' }}>
                              Tantos de Envido estimados:
                            </div>
                            {Object.entries(hypothesesInfo.dists.envidoRanges).map(([range, prob]) => (
                              <div key={range} className="distribution-bar-container">
                                <span className="dist-label">{range}</span>
                                <div className="dist-bar-bg">
                                  <div className="dist-bar-fill" style={{ width: `${prob * 100}%` }}></div>
                                </div>
                                <span className="dist-val">{(prob * 100).toFixed(0)}%</span>
                              </div>
                            ))}
                          </div>

                          <div>
                            <div style={{ fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--primary)', marginBottom: '5px' }}>
                              Fuerza de Truco estimada:
                            </div>
                            {Object.entries(hypothesesInfo.dists.trucoRanges).map(([range, prob]) => {
                              let label = range;
                              if (range === '3-10') label = 'Débil (3-10)';
                              else if (range === '11-20') label = 'Media (11-20)';
                              else if (range === '21-27') label = 'Fuerte (21-27)';
                              else if (range === '28-39') label = 'Muy Fuerte';
                              return (
                                <div key={range} className="distribution-bar-container">
                                  <span className="dist-label" style={{ width: '90px' }}>{label}</span>
                                  <div className="dist-bar-bg">
                                    <div className="dist-bar-fill" style={{ width: `${prob * 100}%`, backgroundColor: 'var(--accent)' }}></div>
                                  </div>
                                  <span className="dist-val">{(prob * 100).toFixed(0)}%</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="section-box" style={{ textAlign: 'center', padding: '30px 10px', color: 'var(--text-muted)' }}>
                  No hay mano iniciada. Carga tus cartas en la Columna 2 para ver análisis.
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="analytics-dashboard">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <h2 style={{ margin: 0, color: 'var(--primary)', fontSize: '1.4rem' }}>Análisis Estadístico y Perfiles</h2>
            <button className="btn btn-danger" onClick={handleClearStats} disabled={recordedHands.length === 0}>
              Borrar Todo el Historial
            </button>
          </div>

          <div className="stat-card-row">
            <div className="stat-card">
              <div className="stat-card-value">{analyticsData.totalHands}</div>
              <div className="stat-card-label">Manos Registradas</div>
            </div>
            <div className="stat-card">
              <div className="stat-card-value">{analyticsData.winRate}%</div>
              <div className="stat-card-label">Victoria Global</div>
            </div>
            <div className="stat-card">
              <div className="stat-card-value">{analyticsData.winRateAsMano}%</div>
              <div className="stat-card-label">Efectividad Mano</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                ({analyticsData.winsAsMano} de {analyticsData.totalAsMano})
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-card-value">{analyticsData.winRateAsPie}%</div>
              <div className="stat-card-label">Efectividad Pie</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                ({analyticsData.winsAsPie} de {analyticsData.totalAsPie})
              </div>
            </div>
          </div>

          <div className="analytics-grid">
            <div className="section-box">
              <h3>Perfil de Estilo de Juego</h3>
              <div style={{ marginBottom: '15px' }}>
                {analyticsData.profile.tags.map((tag, idx) => (
                  <span key={idx} className="tag-pill">{tag}</span>
                ))}
              </div>

              <div className="profile-radar-bar">
                <div className="profile-radar-info">
                  <span>Agresividad (Cantos y Quiero)</span>
                  <span>{analyticsData.profile.agresivo}%</span>
                </div>
                <div className="profile-radar-fill-bg">
                  <div className="profile-radar-fill bg-agresivo" style={{ width: `${analyticsData.profile.agresivo}%` }}></div>
                </div>
              </div>

              <div className="profile-radar-bar">
                <div className="profile-radar-info">
                  <span>Conservador (Mazo y Prudencia)</span>
                  <span>{analyticsData.profile.conservador}%</span>
                </div>
                <div className="profile-radar-fill-bg">
                  <div className="profile-radar-fill bg-conservador" style={{ width: `${analyticsData.profile.conservador}%` }}></div>
                </div>
              </div>

              <div className="profile-radar-bar">
                <div className="profile-radar-info">
                  <span>Frecuencia de Bluffs / Mentiras</span>
                  <span>{analyticsData.profile.bluffero}%</span>
                </div>
                <div className="profile-radar-fill-bg">
                  <div className="profile-radar-fill bg-bluffero" style={{ width: `${analyticsData.profile.bluffero}%` }}></div>
                </div>
              </div>

              <div className="profile-radar-bar">
                <div className="profile-radar-info">
                  <span>Alineación con el Advisor (Calculador)</span>
                  <span>{analyticsData.profile.calculador}%</span>
                </div>
                <div className="profile-radar-fill-bg">
                  <div className="profile-radar-fill bg-calculador" style={{ width: `${analyticsData.profile.calculador}%` }}></div>
                </div>
              </div>

              <div style={{ marginTop: '20px', borderTop: '1px dashed var(--border)', paddingTop: '15px' }}>
                <h4 style={{ margin: '0 0 5px 0', fontSize: '0.85rem', color: '#81c784' }}>Fortalezas Clave</h4>
                <ul className="bullet-list strengths">
                  {analyticsData.profile.strengths.map((str, idx) => <li key={idx}>{str}</li>)}
                </ul>

                <h4 style={{ margin: '15px 0 5px 0', fontSize: '0.85rem', color: '#e57373' }}>Debilidades a Corregir</h4>
                <ul className="bullet-list weaknesses">
                  {analyticsData.profile.weaknesses.map((weak, idx) => <li key={idx}>{weak}</li>)}
                </ul>
              </div>
            </div>

            <div className="section-box" style={{ display: 'flex', flexDirection: 'column', gap: '15px' }}>
              <div>
                <h3>Rendimiento del Envido por Tantos</h3>
                <table className="debug-table" style={{ fontSize: '0.85rem' }}>
                  <thead>
                    <tr>
                      <th>Rango de Tantos</th>
                      <th>Manos Jugadas</th>
                      <th>Ganadas</th>
                      <th>Win Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(analyticsData.envidoStats).map(([range, stats]: any) => (
                      <tr key={range}>
                        <td><strong>{range} tantos</strong></td>
                        <td>{stats.played}</td>
                        <td>{stats.won}</td>
                        <td style={{ color: stats.winRate >= 50 ? '#81c784' : '#e57373', fontWeight: 'bold' }}>
                          {stats.winRate}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h3>Frecuencia de Cantos</h3>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '0.85rem' }}>
                  <div className="state-row">
                    <span className="state-label">Envidos cantados:</span>
                    <span className="state-val">{analyticsData.shoutFreqs.envido}%</span>
                  </div>
                  <div className="state-row">
                    <span className="state-label">Trucos cantados:</span>
                    <span className="state-val">{analyticsData.shoutFreqs.truco}%</span>
                  </div>
                  <div className="state-row">
                    <span className="state-label">Retrucos cantados:</span>
                    <span className="state-val">{analyticsData.shoutFreqs.retruco}%</span>
                  </div>
                  <div className="state-row">
                    <span className="state-label">Vale 4 cantados:</span>
                    <span className="state-val">{analyticsData.shoutFreqs.vale4}%</span>
                  </div>
                  <div className="state-row" style={{ gridColumn: 'span 2', borderTop: '1px dashed var(--border)', paddingTop: '8px', marginTop: '4px' }}>
                    <span className="state-label">Respuestas Quiero:</span>
                    <span className="state-val" style={{ color: 'var(--primary)' }}>{analyticsData.shoutFreqs.quiero}%</span>
                  </div>
                  <div className="state-row" style={{ gridColumn: 'span 2' }}>
                    <span className="state-label">Respuestas No Quiero:</span>
                    <span className="state-val" style={{ color: 'var(--danger)' }}>{analyticsData.shoutFreqs.noQuiero}%</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="analytics-grid">
            <div className="section-box">
              <h3>Detección Automática de Patrones / Insights</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' }}>
                {analyticsData.insights.map((insight, idx) => (
                  <div key={idx} className="insight-box">
                    {insight}
                  </div>
                ))}
              </div>
            </div>

            <div className="section-box">
              <h3>Telemetría de Bluffs (Mentiras)</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '15px', marginTop: '10px' }}>
                <div style={{ background: 'rgba(255, 152, 0, 0.05)', border: '1px solid var(--accent)', padding: '15px', borderRadius: '4px' }}>
                  <h4 style={{ margin: '0 0 10px 0', color: 'var(--accent)', fontSize: '0.9rem' }}>
                    Bluffs de Envido (Canto con &lt; 23 tantos)
                  </h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', textAlign: 'center' }}>
                    <div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>
                        {analyticsData.bluffTelemetry.envidoBluffs}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Intentos</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>
                        {analyticsData.bluffTelemetry.envidoBluffWins}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Ganados</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--accent)' }}>
                        {analyticsData.bluffTelemetry.envidoBluffWinRate}%
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Efectividad</div>
                    </div>
                  </div>
                </div>

                <div style={{ background: 'rgba(255, 152, 0, 0.05)', border: '1px solid var(--accent)', padding: '15px', borderRadius: '4px' }}>
                  <h4 style={{ margin: '0 0 10px 0', color: 'var(--accent)', fontSize: '0.9rem' }}>
                    Bluffs de Truco (Canto con cartas débiles &lt; 15 fuerza)
                  </h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', textAlign: 'center' }}>
                    <div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>
                        {analyticsData.bluffTelemetry.trucoBluffs}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Intentos</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 'bold' }}>
                        {analyticsData.bluffTelemetry.trucoBluffWins}
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Ganados</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--accent)' }}>
                        {analyticsData.bluffTelemetry.trucoBluffWinRate}%
                      </div>
                      <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Efectividad</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}


      {/* SELECTOR RAPIDO DE CARTA DEL RIVAL (MODAL) */}
      {showRivalCardSelector && (
        <div className="modal-overlay">
          <div className="modal-content">
            <h3 style={{ color: 'var(--accent)', borderBottom: '1px solid var(--border)', paddingBottom: '10px', marginTop: 0 }}>
              ¿Qué carta jugó el rival?
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', margin: '15px 0' }}>
              {SUITS.map(suit => (
                <div key={suit} style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                  <div style={{ width: '80px', fontSize: '0.75rem', fontWeight: 'bold', color: 'var(--text-muted)' }}>
                    {getSuitName(suit)}
                  </div>
                  <div style={{ display: 'flex', gap: '4px', flexGrow: 1 }}>
                    {VALUES.map(value => {
                      const card = { suit, value };
                      const isAvailable = remainingOpponentCards.some(c => c.suit === suit && c.value === value);
                      return (
                        <button
                          key={value}
                          className="btn"
                          disabled={!isAvailable}
                          onClick={() => {
                            pushToken(cardToString(card));
                            setShowRivalCardSelector(false);
                          }}
                          style={{ flexGrow: 1, padding: '6px 0', fontSize: '0.8rem', fontWeight: 'bold' }}
                        >
                          {value}{getSuitSymbol(suit)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn btn-danger" onClick={() => setShowRivalCardSelector(false)}>
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
