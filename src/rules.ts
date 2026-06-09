import { Card, Suit, Player } from './types';

// Jerarquía de cartas del Truco Argentino
// Retorna un peso de 1 (peor, 4) a 14 (mejor, Ancho de Espadas)
export function getTrucoWeight(card: Card): number {
  const { suit, value } = card;
  if (value === 1 && suit === 'e') return 14; // Ancho de espadas
  if (value === 1 && suit === 'b') return 13; // Ancho de bastos
  if (value === 7 && suit === 'e') return 12; // Siete de espadas
  if (value === 7 && suit === 'o') return 11; // Siete de oros
  if (value === 3) return 10;
  if (value === 2) return 9;
  if (value === 1) return 8; // Ancho de copa/oro (falsos)
  if (value === 12) return 7;
  if (value === 11) return 6;
  if (value === 10) return 5;
  if (value === 7) return 4; // Siete de copa/basto (falsos)
  if (value === 6) return 3;
  if (value === 5) return 2;
  if (value === 4) return 1;
  return 0;
}

// Valor de envido de una sola carta
export function getEnvidoWeight(card: Card): number {
  if (card.value >= 10 && card.value <= 12) {
    return 0;
  }
  return card.value;
}

// Cálculo de tantos de envido a partir de una lista de cartas
export function calculateEnvidoPoints(cards: Card[]): number {
  if (cards.length === 0) return 0;
  if (cards.length === 1) return getEnvidoWeight(cards[0]);

  // Agrupar por palo
  const suitGroups: { [key in Suit]?: Card[] } = {};
  for (const card of cards) {
    if (!suitGroups[card.suit]) {
      suitGroups[card.suit] = [];
    }
    suitGroups[card.suit]!.push(card);
  }

  let maxPoints = 0;

  // Buscar parejas del mismo palo
  for (const suit in suitGroups) {
    const group = suitGroups[suit as Suit]!;
    if (group.length >= 2) {
      // Si hay 3 cartas del mismo palo (raro pero posible si no hay Flor), elegimos las dos mejores
      const weights = group.map(getEnvidoWeight).sort((a, b) => b - a);
      const points = weights[0] + weights[1] + 20;
      if (points > maxPoints) {
        maxPoints = points;
      }
    }
  }

  // Si no hay ninguna pareja del mismo palo, el envido es el de la carta más alta
  if (maxPoints === 0) {
    maxPoints = Math.max(...cards.map(getEnvidoWeight));
  }

  return maxPoints;
}

// Determinar el ganador de una baza
export function compareCards(c1: Card, c2: Card): 'c1' | 'c2' | 'tie' {
  const w1 = getTrucoWeight(c1);
  const w2 = getTrucoWeight(c2);
  if (w1 > w2) return 'c1';
  if (w1 < w2) return 'c2';
  return 'tie';
}

// Determinar quién gana la mano completa basándose en el historial de bazas
// Retorna 'player', 'opponent', 'tie' (si sigue parda y faltan bazas/mano) o null si aún no se decide
export function determineHandWinner(
  tricks: { winner: Player | 'tie' | null }[],
  position: 'mano' | 'pie'
): Player | null {
  const w0 = tricks[0]?.winner;
  const w1 = tricks[1]?.winner;
  const w2 = tricks[2]?.winner;

  // Si se han jugado menos de 2 bazas, raramente se decide (excepto si alguien foldeó, pero eso se maneja en el estado)
  // Caso 1: Primera baza decidida
  if (w0 && w0 !== 'tie') {
    if (w1 && w1 !== 'tie') {
      if (w0 === w1) return w0; // Ganó 1ra y 2da
      // Ganaron una cada uno
      if (w2 && w2 !== 'tie') return w2; // Define la 3ra
      if (w2 === 'tie') return w0; // Empatan la 3ra, gana el que ganó la 1ra
    } else if (w1 === 'tie') {
      return w0; // Si la 2da es parda, gana el de la 1ra
    }
  }

  // Caso 2: Primera baza parda
  if (w0 === 'tie') {
    if (w1 && w1 !== 'tie') {
      return w1; // Empate la primera, decide la segunda
    } else if (w1 === 'tie') {
      if (w2 && w2 !== 'tie') {
        return w2; // Empate 1ra y 2da, decide la tercera
      } else if (w2 === 'tie') {
        // Empate en las tres! Gana el que es mano
        return position === 'mano' ? 'player' : 'opponent';
      }
    }
  }

  return null;
}
