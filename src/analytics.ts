import { RecordedHand } from './db';
import { calculateEnvidoPoints, getTrucoWeight } from './rules';

export interface GameAnalytics {
  totalHands: number;
  winRate: number;
  wins: number;
  losses: number;
  winsAsMano: number;
  totalAsMano: number;
  winRateAsMano: number;
  winsAsPie: number;
  totalAsPie: number;
  winRateAsPie: number;
  
  // Envido performance
  envidoStats: {
    [range: string]: {
      played: number;
      won: number;
      winRate: number;
    }
  };

  // Bid frequencies
  shoutFreqs: {
    envido: number; // % of hands where we shouted envido/re/fe
    truco: number;  // % of hands where we shouted truco
    retruco: number; // % of hands where we shouted retruco
    vale4: number;  // % of hands where we shouted vale4
    quiero: number; // % of times we said 'q' when challenged
    noQuiero: number; // % of times we said 'wq' when challenged
  };

  // Profile tags and attributes
  profile: {
    agresivo: number;    // 0 - 100
    conservador: number; // 0 - 100
    bluffero: number;    // 0 - 100
    calculador: number;  // 0 - 100
    tags: string[];
    strengths: string[];
    weaknesses: string[];
  };

  // Automated Insights
  insights: string[];

  // Bluff Telemetry
  bluffTelemetry: {
    envidoBluffs: number;
    envidoBluffWins: number;
    envidoBluffWinRate: number;
    trucoBluffs: number;
    trucoBluffWins: number;
    trucoBluffWinRate: number;
  };
}

export function analyzeGameplay(hands: RecordedHand[]): GameAnalytics {
  const totalHands = hands.length;
  if (totalHands === 0) {
    return createEmptyAnalytics();
  }

  // 1. General Stats
  let wins = 0;
  let losses = 0;
  let totalAsMano = 0;
  let winsAsMano = 0;
  let totalAsPie = 0;
  let winsAsPie = 0;

  // Envido ranges
  const envidoRanges = {
    '0-10': { played: 0, won: 0 },
    '11-20': { played: 0, won: 0 },
    '21-25': { played: 0, won: 0 },
    '26-30': { played: 0, won: 0 },
    '31-33': { played: 0, won: 0 }
  };

  // Bid occurrences
  let envidoShouts = 0;
  let trucoShouts = 0;
  let retrucoShouts = 0;
  let vale4Shouts = 0;
  let totalChallengesReceived = 0;
  let quieroCount = 0;
  let noQuieroCount = 0;

  // Bluffing counters
  let envidoBluffs = 0;
  let envidoBluffWins = 0;
  let trucoBluffs = 0;
  let trucoBluffWins = 0;

  // Pattern detection heuristics variables
  let scoreDiffLosingShouts = 0; // shouts when losing by >= 5 points
  let scoreDiffWinningShouts = 0; // shouts when winning by >= 5 points
  let handsLosing = 0;
  let handsWinning = 0;
  let riskActionsLosing = 0;

  for (const hand of hands) {
    const isWin = hand.winner === 'player';
    if (isWin) wins++;
    else if (hand.winner === 'opponent') losses++;

    if (hand.position === 'mano') {
      totalAsMano++;
      if (isWin) winsAsMano++;
    } else {
      totalAsPie++;
      if (isWin) winsAsPie++;
    }

    // Inspect Envido
    const hasEnvidoActive = hand.envidoHistory.length > 0;
    const playerPoints = calculateEnvidoPoints(hand.myHand);
    let range: keyof typeof envidoRanges = '0-10';
    if (playerPoints <= 10) range = '0-10';
    else if (playerPoints <= 20) range = '11-20';
    else if (playerPoints <= 25) range = '21-25';
    else if (playerPoints <= 30) range = '26-30';
    else range = '31-33';

    if (hasEnvidoActive) {
      envidoRanges[range].played++;
      const playerWonEnvido = hand.envidoHistory.some(h => h.action === 'q' || h.action === 'wq') && 
        ((hand.myHand && hand.opponentPoints !== null && playerPoints > hand.opponentPoints) || 
         (hand.envidoHistory.some(h => h.player === 'opponent' && h.action === 'wq')) ||
         (hand.opponentPoints === -1)); // Rival said buenas

      if (playerWonEnvido) {
        envidoRanges[range].won++;
      }

      // Detect Envido Bluff: shouted envido/re/fe with envido points < 23
      const weShoutedEnvidoChall = hand.envidoHistory.some(h => h.player === 'player' && ['e', 're', 'fe'].includes(h.action));
      if (weShoutedEnvidoChall && playerPoints < 23) {
        envidoBluffs++;
        if (playerWonEnvido) {
          envidoBluffWins++;
        }
      }
    }

    // Inspect Player Bids
    const weShoutedE = hand.envidoHistory.some(h => h.player === 'player' && ['e', 're', 'fe'].includes(h.action));
    const weShoutedT = hand.trucoHistory.some(h => h.player === 'player' && h.action === 't');
    const weShoutedRt = hand.trucoHistory.some(h => h.player === 'player' && h.action === 'rt');
    const weShoutedV4 = hand.trucoHistory.some(h => h.player === 'player' && h.action === 'v4');

    if (weShoutedE) envidoShouts++;
    if (weShoutedT) trucoShouts++;
    if (weShoutedRt) retrucoShouts++;
    if (weShoutedV4) vale4Shouts++;

    // Challenges responses
    const envidoChallengesToUs = hand.envidoHistory.filter(h => h.player === 'opponent' && ['e', 're', 'fe'].includes(h.action));
    const trucoChallengesToUs = hand.trucoHistory.filter(h => h.player === 'opponent' && ['t', 'rt', 'v4'].includes(h.action));
    
    totalChallengesReceived += (envidoChallengesToUs.length + trucoChallengesToUs.length);
    
    const ourQuieros = hand.envidoHistory.filter(h => h.player === 'player' && h.action === 'q').length +
                       hand.trucoHistory.filter(h => h.player === 'player' && h.action === 'q').length;
    const ourNoQuieros = hand.envidoHistory.filter(h => h.player === 'player' && h.action === 'wq').length +
                         hand.trucoHistory.filter(h => h.player === 'player' && h.action === 'wq').length;
    quieroCount += ourQuieros;
    noQuieroCount += ourNoQuieros;

    // Detect Truco Bluff: player shouted truco or retruco with average remaining card strength in hand < 15
    const weShoutedTrucoOrRt = weShoutedT || weShoutedRt;
    const handTrucoStrength = hand.myHand.reduce((acc, c) => acc + getTrucoWeight(c), 0);
    if (weShoutedTrucoOrRt && handTrucoStrength < 15) {
      trucoBluffs++;
      if (isWin) {
        trucoBluffWins++;
      }
    }

    // Tendencies when winning vs losing
    const scoreDiff = hand.initialScore.player - hand.initialScore.opponent;
    if (scoreDiff <= -5) {
      handsLosing++;
      if (weShoutedT || weShoutedRt || weShoutedV4 || weShoutedE) {
        riskActionsLosing++;
      }
    }
  }

  // 2. Compute Frequencies
  const envidoStats = {} as any;
  for (const [r, stats] of Object.entries(envidoRanges)) {
    envidoStats[r] = {
      played: stats.played,
      won: stats.won,
      winRate: stats.played > 0 ? Math.round((stats.won / stats.played) * 100) : 0
    };
  }

  const shoutFreqs = {
    envido: Math.round((envidoShouts / totalHands) * 100),
    truco: Math.round((trucoShouts / totalHands) * 100),
    retruco: Math.round((retrucoShouts / totalHands) * 100),
    vale4: Math.round((vale4Shouts / totalHands) * 100),
    quiero: totalChallengesReceived > 0 ? Math.round((quieroCount / totalChallengesReceived) * 100) : 0,
    noQuiero: totalChallengesReceived > 0 ? Math.round((noQuieroCount / totalChallengesReceived) * 100) : 0
  };

  // 3. Profiles Heuristics (0 - 100)
  // Agresivo: high truco/retruco/vale4 shouts and high quiero rate
  const agresivoScore = Math.min(100, Math.round(
    (shoutFreqs.truco * 0.4) + (shoutFreqs.retruco * 0.3) + (shoutFreqs.vale4 * 0.3) + (shoutFreqs.quiero * 0.3)
  ));

  // Conservador: high noQuiero rate, low truco shouts
  const conservadorScore = Math.min(100, Math.round(
    (shoutFreqs.noQuiero * 0.6) + (Math.max(0, 50 - shoutFreqs.truco) * 0.8)
  ));

  // Bluffero: high percentage of bluffing envidos or trucos
  const totalBluffAttempts = envidoBluffs + trucoBluffs;
  const blufferoScore = Math.min(100, Math.round(
    totalHands > 0 ? (totalBluffAttempts / totalHands) * 150 : 0
  ));

  // Calculador: matches advisor recommendations (> 80% matches)
  let recommendationsCount = 0;
  let matchesCount = 0;
  for (const hand of hands) {
    for (const rec of hand.recommendations) {
      recommendationsCount++;
      if (rec.recommendedAction.toLowerCase() === rec.actionTaken.toLowerCase()) {
        matchesCount++;
      }
    }
  }
  const calculadorScore = recommendationsCount > 0 ? Math.round((matchesCount / recommendationsCount) * 100) : 50;

  // Dynamic tags
  const tags: string[] = [];
  if (agresivoScore > 65) tags.push('Agresivo');
  else if (conservadorScore > 60) tags.push('Conservador');
  
  if (blufferoScore > 40) tags.push('Mentiroso (Bluffero)');
  if (calculadorScore > 75) tags.push('Calculador / Estratega');
  if (shoutFreqs.envido > 40 && envidoStats['26-30'].winRate > 60) tags.push('Especialista en Envido');
  if (tags.length === 0) tags.push('Equilibrado');

  // Strengths and Weaknesses
  const strengths: string[] = [];
  const weaknesses: string[] = [];

  if (winsAsMano > winsAsPie) {
    strengths.push('Rendimiento muy sólido siendo Mano (aprovechas la primera baza).');
  } else if (winsAsPie > winsAsMano) {
    strengths.push('Excelente defensa jugando de Pie (sabes contraatacar).');
  }

  if (envidoStats['21-25'].winRate > 50) {
    strengths.push('Gran efectividad maximizando puntos en envidos de rango medio (21-25).');
  }
  if (calculadorScore > 80) {
    strengths.push('Excelente disciplina táctica (sigues las recomendaciones matemáticas de mayor EV).');
  }

  if (blufferoScore > 50 && (envidoBluffWins === 0 && trucoBluffWins === 0)) {
    weaknesses.push('Bluffeo ineficaz: delatas tus malas manos o arriesgas de más con cartas débiles.');
  }
  if (shoutFreqs.noQuiero > 50) {
    weaknesses.push('Demasiado cauteloso: regalas muchos puntos de Truco/Envido escapándote al mazo.');
  }
  if (shoutFreqs.quiero > 70 && losses > wins) {
    weaknesses.push('Exceso de curiosidad: aceptas desafíos difíciles con cartas poco competitivas.');
  }

  // 4. Automated Insights Generation
  const insights: string[] = [];
  
  // Win rate statistics
  insights.push(`Tu porcentaje de victoria global es del ${Math.round((wins / totalHands) * 100)}% a lo largo de ${totalHands} manos.`);

  // Envido insight
  const played26_30 = envidoStats['26-30'].played;
  if (played26_30 > 0) {
    insights.push(`Ganás el ${envidoStats['26-30'].winRate}% de los envidos cuando cantás en el rango clave de 26-30 tantos.`);
  }

  // Position insight
  const diffPos = Math.abs((winsAsMano / (totalAsMano || 1)) - (winsAsPie / (totalAsPie || 1)));
  if (diffPos > 0.10) {
    const isManoBetter = (winsAsMano / (totalAsMano || 1)) > (winsAsPie / (totalAsPie || 1));
    insights.push(`Tu rendimiento es un ${Math.round(diffPos * 100)}% superior siendo ${isManoBetter ? 'Mano' : 'Pie'}.`);
  }

  // Risk behavior when losing
  if (handsLosing > 0) {
    const riskRate = riskActionsLosing / handsLosing;
    if (riskRate > 0.5) {
      insights.push(`Cuando vas perdiendo por más de 5 puntos, incrementas tus apuestas (Truco/Envido) en un ${Math.round(riskRate * 100)}% de las manos.`);
    }
  }

  // Bluff efficiency
  if (envidoBluffs > 0) {
    const bluffWinRate = Math.round((envidoBluffWins / envidoBluffs) * 100);
    insights.push(`Tus bluffs de Envido (menos de 23 tantos) tienen un éxito del ${bluffWinRate}%.`);
  }
  if (trucoBluffs > 0) {
    const bluffWinRate = Math.round((trucoBluffWins / trucoBluffs) * 100);
    insights.push(`Tus bluffs de Truco (mano con fuerza menor a 15) logran ganar el chico el ${bluffWinRate}% de las veces.`);
  }

  return {
    totalHands,
    winRate: Math.round((wins / totalHands) * 100),
    wins,
    losses,
    winsAsMano,
    totalAsMano,
    winRateAsMano: totalAsMano > 0 ? Math.round((winsAsMano / totalAsMano) * 100) : 0,
    winsAsPie,
    totalAsPie,
    winRateAsPie: totalAsPie > 0 ? Math.round((winsAsPie / totalAsPie) * 100) : 0,
    envidoStats,
    shoutFreqs,
    profile: {
      agresivo: agresivoScore,
      conservador: conservadorScore,
      bluffero: blufferoScore,
      calculador: calculadorScore,
      tags,
      strengths: strengths.length > 0 ? strengths : ['Juego equilibrado.'],
      weaknesses: weaknesses.length > 0 ? weaknesses : ['Ninguna debilidad crítica detectada.']
    },
    insights: insights.length > 0 ? insights : ['Registra más manos para generar conclusiones automáticas.'],
    bluffTelemetry: {
      envidoBluffs,
      envidoBluffWins,
      envidoBluffWinRate: envidoBluffs > 0 ? Math.round((envidoBluffWins / envidoBluffs) * 100) : 0,
      trucoBluffs,
      trucoBluffWins,
      trucoBluffWinRate: trucoBluffs > 0 ? Math.round((trucoBluffWins / trucoBluffs) * 100) : 0
    }
  };
}

function createEmptyAnalytics(): GameAnalytics {
  return {
    totalHands: 0,
    winRate: 0,
    wins: 0,
    losses: 0,
    winsAsMano: 0,
    totalAsMano: 0,
    winRateAsMano: 0,
    winsAsPie: 0,
    totalAsPie: 0,
    winRateAsPie: 0,
    envidoStats: {
      '0-10': { played: 0, won: 0, winRate: 0 },
      '11-20': { played: 0, won: 0, winRate: 0 },
      '21-25': { played: 0, won: 0, winRate: 0 },
      '26-30': { played: 0, won: 0, winRate: 0 },
      '31-33': { played: 0, won: 0, winRate: 0 }
    },
    shoutFreqs: {
      envido: 0,
      truco: 0,
      retruco: 0,
      vale4: 0,
      quiero: 0,
      noQuiero: 0
    },
    profile: {
      agresivo: 50,
      conservador: 50,
      bluffero: 0,
      calculador: 50,
      tags: ['Sin Perfil'],
      strengths: ['Requiere registrar partidas.'],
      weaknesses: ['Requiere registrar partidas.']
    },
    insights: ['No hay datos suficientes. Juega y registra al menos 1 mano.'],
    bluffTelemetry: {
      envidoBluffs: 0,
      envidoBluffWins: 0,
      envidoBluffWinRate: 0,
      trucoBluffs: 0,
      trucoBluffWins: 0,
      trucoBluffWinRate: 0
    }
  };
}
