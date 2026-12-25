// The games behind the famous positions, for guessing the moves and playing the whole
// game through. Pure data: no chess.js import, because the eagerly loaded lobby lists them.
// Moves follow the source named above each game, a Wikipedia article unless noted;
// tests/client/famousGames.test.ts replays every one of them.
import type { LocalizedText } from './famousPositions';

export interface FamousGame {
  /** Id of the famous position where the guessing starts. */
  id: string;
  year: number;
  players: { w: string; b: string };
  /** SAN moves from the standard start to the position; absent when only a diagram is published. */
  opening?: string;
  /** SAN moves from the position to the end of the game. */
  continuation: string;
  /**
   * How many of the player's moves to guess. Any later moves are only shown. Stop before
   * a move that an engine finds weaker than another: the better move would be turned down.
   */
  guesses: number;
  /** The idea to take away, shown once the moves have been found. */
  lesson: LocalizedText;
}

/** In the order they were played. */
export const FAMOUS_GAMES: readonly FamousGame[] = [
  {
    // Legal Trap
    id: 'legal-mate',
    year: 1750,
    players: { w: 'Légal', b: 'Saint Brie' },
    opening: 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1',
    continuation: 'Bxf7+ Ke7 Nd5#',
    guesses: 2,
    lesson: {
      en: 'A piece pinned to the queen can still move when the threat is bigger than the queen. Three minor pieces were enough to mate a king that had not castled.',
      zh: '被牵制在后前面的子仍然可以走，只要它带来的威胁比后更大。对付还没易位的王，三个轻子就足以将杀。',
      fr: 'Une pièce clouée sur la dame peut tout de même jouer si la menace vaut plus que la dame. Trois pièces mineures ont suffi à mater un roi qui n’avait pas roqué.',
      es: 'Una pieza clavada ante la dama puede moverse si la amenaza vale más que la dama. Tres piezas menores bastaron para dar mate a un rey sin enrocar.',
      ja: 'クイーンの前でピンされた駒も、クイーン以上の狙いがあれば動けます。キャスリングしていないキングは、小駒3つだけで詰みました。',
    },
  },
  {
    // Immortal Game
    id: 'immortal-1851',
    year: 1851,
    players: { w: 'Anderssen', b: 'Kieseritzky' },
    opening: 'e4 e5 f4 exf4 Bc4 Qh4+ Kf1 b5 Bxb5 Nf6 Nf3 Qh6 d3 Nh5 Nh4 Qg5 Nf5 c6 g4 Nf6 Rg1 cxb5 h4 Qg6 h5 Qg5 Qf3 Ng8 Bxf4 Qf6 Nc3 Bc5 Nd5 Qxb2 Bd6 Bxg1 e5 Qxa1+ Ke2 Na6 Nxg7+ Kd8',
    continuation: 'Qf6+ Nxf6 Be7#',
    guesses: 2,
    lesson: {
      en: 'Anderssen gave up a bishop, both rooks and the queen, then mated with his last three pieces. Black had more material, but the queen and bishop on the first rank were too far away to defend.',
      zh: 'Anderssen 先后弃掉一象、双车和后，用剩下的三个轻子完成将杀。黑方子力占优，但深入第一横线的后和象离得太远，来不及回防。',
      fr: 'Anderssen a donné un fou, ses deux tours et sa dame, puis maté avec ses trois dernières pièces. Les Noirs avaient plus de matériel, mais leur dame et leur fou, sur la première rangée, étaient trop loin pour défendre.',
      es: 'Anderssen entregó un alfil, las dos torres y la dama, y dio mate con sus tres últimas piezas. Las negras tenían más material, pero su dama y su alfil, en la primera fila, estaban demasiado lejos para defender.',
      ja: 'アンデルセンはビショップ、ルーク2つ、クイーンを捨て、残った小駒3つで詰ませました。黒は駒得でしたが、1段目に入り込んだクイーンとビショップは守りに戻れませんでした。',
    },
  },
  {
    // Evergreen Game
    id: 'evergreen-1852',
    year: 1852,
    players: { w: 'Anderssen', b: 'Dufresne' },
    opening: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4 exd4 O-O d3 Qb3 Qf6 e5 Qg6 Re1 Nge7 Ba3 b5 Qxb5 Rb8 Qa4 Bb6 Nbd2 Bb7 Ne4 Qf5 Bxd3 Qh5 Nf6+ gxf6 exf6 Rg8 Rad1 Qxf3',
    continuation: 'Rxe7+ Nxe7 Qxd7+ Kxd7 Bf5+ Ke8 Bd7+ Kf8 Bxe7#',
    guesses: 5,
    lesson: {
      en: 'The queen sacrifice drags the king into a double check. Both checking pieces can be captured, but never both at once, so the king has to run into the mating net.',
      zh: '弃后把王引到双将之下。两个将军的子虽然都能被吃，却不可能同时吃掉，王只能逃进杀网。',
      fr: 'Le sacrifice de dame attire le roi dans un échec double. Chacune des deux pièces peut être prise, mais jamais les deux à la fois : le roi doit fuir dans le filet de mat.',
      es: 'El sacrificio de dama arrastra al rey a un jaque doble. Cada una de las dos piezas se puede capturar, pero nunca ambas a la vez, así que el rey debe huir hacia la red de mate.',
      ja: 'クイーンのサクリファイスで、キングをダブルチェックに引きずり出します。チェックしている駒はどちらも取れますが、同時には取れないため、キングは詰みの網へ逃げるしかありません。',
    },
  },
  {
    // Opera Game
    id: 'opera-1858',
    year: 1858,
    players: { w: 'Morphy', b: 'Duke Karl & Count Isouard' },
    opening: 'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7',
    continuation: 'Qb8+ Nxb8 Rd8#',
    guesses: 2,
    lesson: {
      en: 'Morphy brought every piece into play while Black’s king’s bishop and h-rook never moved. The queen lures the knight off the d-file, and the rook mates with the bishop’s support.',
      zh: 'Morphy 的每个子都投入了战斗，而黑方的王翼象和 h 线车一步未动。弃后把马引离 d 线，车便在象的支援下将杀。',
      fr: 'Morphy a mis toutes ses pièces en jeu alors que le fou-roi et la tour h des Noirs n’ont jamais bougé. La dame attire le cavalier hors de la colonne d, et la tour mate avec l’appui du fou.',
      es: 'Morphy puso en juego todas sus piezas mientras el alfil de rey y la torre h de las negras no se movieron nunca. La dama saca al caballo de la columna d y la torre da mate con el apoyo del alfil.',
      ja: 'モーフィーは全ての駒を働かせましたが、黒のキング側のビショップとhファイルのルークは一度も動いていません。クイーンでナイトをdファイルからそらし、ビショップに支えられたルークが詰ませます。',
    },
  },
  {
    // Lasker versus Bauer, Amsterdam, 1889
    id: 'lasker-bauer-1889',
    year: 1889,
    players: { w: 'Lasker', b: 'Bauer' },
    opening: 'f4 d5 e3 Nf6 b3 e6 Bb2 Be7 Bd3 b6 Nc3 Bb7 Nf3 Nbd7 O-O O-O Ne2 c5 Ng3 Qc7 Ne5 Nxe5 Bxe5 Qc6 Qe2 a6 Nh5 Nxh5',
    continuation: 'Bxh7+ Kxh7 Qxh5+ Kg8 Bxg7 Kxg7 Qg4+ Kh7 Rf3 e5 Rh3+ Qh6 Rxh6+ Kxh6 Qd7 Bf6 Qxb7 Kg7 Rf1 Rab8 Qd7 Rfd8 Qg4+ Kf8 fxe5 Bg7 e6 Rb7 Qg6 f6 Rxf6+ Bxf6 Qxf6+ Ke8 Qh8+ Ke7 Qg7+ Kxe6 Qxb7 Rd6 Qxa6 d4 exd4 cxd4 h4 d3 Qxd3',
    guesses: 8,
    lesson: {
      en: 'Two bishops for the pawns on h7 and g7 left the king bare, and the rook swung over by f3 to h3. Black had to give up the queen, and then 22.Qd7 attacked both bishops at once.',
      zh: '用双象换掉 h7 和 g7 兵，黑王便失去掩护，车再经 f3 调到 h3。黑方被迫弃后，随后 22.Qd7 又同时攻击两个象。',
      fr: 'Deux fous contre les pions h7 et g7 : le roi se retrouve à découvert et la tour arrive par f3 en h3. Les Noirs doivent rendre la dame, puis 22.Qd7 attaque les deux fous à la fois.',
      es: 'Dos alfiles por los peones de h7 y g7 dejaron al rey al descubierto, y la torre llegó por f3 a h3. Las negras tuvieron que entregar la dama y luego 22.Qd7 atacó a los dos alfiles a la vez.',
      ja: 'ビショップ2つでh7とg7のポーンを払ってキングを裸にし、ルークをf3からh3へ回します。黒はクイーンを手放すしかなく、続く22.Qd7が2つのビショップを同時に狙いました。',
    },
  },
  {
    // Rotlewi versus Rubinstein
    id: 'rotlewi-rubinstein-1907',
    year: 1907,
    players: { w: 'Rotlewi', b: 'Rubinstein' },
    opening: 'd4 d5 Nf3 e6 e3 c5 c4 Nc6 Nc3 Nf6 dxc5 Bxc5 a3 a6 b4 Bd6 Bb2 O-O Qd2 Qe7 Bd3 dxc4 Bxc4 b5 Bd3 Rd8 Qe2 Bb7 O-O Ne5 Nxe5 Bxe5 f4 Bc7 e4 Rac8 e5 Bb6+ Kh1 Ng4 Be4 Qh4 g3',
    continuation: 'Rxc3 gxh4 Rd2 Qxd2 Bxe4+ Qg2 Rh3',
    guesses: 4,
    lesson: {
      en: 'The white queen had to guard both e4 and h2, and each sacrifice pulled another defender away. After 25...Rh3 White resigned: mate on h2 could only be delayed.',
      zh: '白后要同时守住 e4 和 h2，而每一次弃子都再引开一个防守子。25...Rh3 之后白方认输：h2 的将杀只能拖延，无法阻止。',
      fr: 'La dame blanche devait garder à la fois e4 et h2, et chaque sacrifice écartait un défenseur de plus. Après 25...Rh3, les Blancs ont abandonné : le mat en h2 ne pouvait qu’être retardé.',
      es: 'La dama blanca debía vigilar a la vez e4 y h2, y cada sacrificio apartaba a otro defensor. Tras 25...Rh3 las blancas se rindieron: el mate en h2 solo se podía retrasar.',
      ja: '白のクイーンはe4とh2を同時に守らなければならず、サクリファイスのたびに守り駒が引き離されました。25...Rh3で白は投了。h2での詰みは先延ばしにしかできません。',
    },
  },
  {
    // Edward Winter, "Réti v Tartakower, Vienna, 1910", chesshistory.com. The reports of 1910
    // and 1911 end with 10.Bg5+ Resigns; the mate is the ending given ever since.
    id: 'reti-tartakower-1910',
    year: 1910,
    players: { w: 'Réti', b: 'Tartakower' },
    opening: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nf6 Qd3 e5 dxe5 Qa5+ Bd2 Qxe5 O-O-O Nxe4',
    continuation: 'Qd8+ Kxd8 Bg5+ Kc7 Bd8#',
    guesses: 3,
    lesson: {
      en: 'Black won a knight but left the king on the open d-file. After the double check from rook and bishop only two king moves are legal, and both allow mate: 10...Ke8 is met by 11.Rd8#.',
      zh: '黑方赢得一马，却把王留在开放的 d 线附近。车和象双将之后，黑王只有两种走法，而且都会被将杀：10...Ke8 则 11.Rd8#。',
      fr: 'Les Noirs ont gagné un cavalier mais laissé leur roi près de la colonne d ouverte. Après l’échec double de la tour et du fou, le roi n’a que deux coups, et les deux permettent le mat : 10...Ke8 11.Rd8#.',
      es: 'Las negras ganaron un caballo, pero dejaron al rey junto a la columna d abierta. Tras el jaque doble de torre y alfil, el rey solo tiene dos jugadas y ambas permiten el mate: 10...Ke8 11.Rd8#.',
      ja: '黒はナイトを得しましたが、キングを開いたdファイルのそばに残しました。ルークとビショップのダブルチェックの後、キングの手は2つだけで、どちらも詰みます。10...Ke8には11.Rd8#です。',
    },
  },
  {
    // Levitsky versus Marshall
    id: 'levitsky-marshall-1912',
    year: 1912,
    players: { w: 'Levitsky', b: 'Marshall' },
    opening: 'd4 e6 e4 d5 Nc3 c5 Nf3 Nc6 exd5 exd5 Be2 Nf6 O-O Be7 Bg5 O-O dxc5 Be6 Nd4 Bxc5 Nxe6 fxe6 Bg4 Qd6 Bh3 Rae8 Qd2 Bb4 Bxf6 Rxf6 Rad1 Qc5 Qe2 Bxc3 bxc3 Qxc3 Rxd5 Nd4 Qh5 Ref8 Re5 Rh6 Qg5',
    continuation: 'Rxh3 Rc5 Qg3',
    guesses: 2,
    lesson: {
      en: 'The queen on g3 threatens mate on h2. Taking her with either pawn runs into mate, and 24.Qxg3 Ne2+ leads to a lost endgame, so Levitsky resigned.',
      zh: 'g3 的后威胁在 h2 将杀。用任何一个兵吃它都会被将杀，24.Qxg3 Ne2+ 则进入必败残局，于是 Levitsky 认输。',
      fr: 'La dame en g3 menace mat en h2. La prendre avec l’un ou l’autre pion mène au mat, et 24.Qxg3 Ne2+ à une finale perdue : Levitsky a abandonné.',
      es: 'La dama en g3 amenaza mate en h2. Capturarla con cualquiera de los peones lleva al mate, y 24.Qxg3 Ne2+ a un final perdido, así que Levitsky se rindió.',
      ja: 'g3のクイーンはh2での詰みを狙っています。どちらのポーンで取っても詰み、24.Qxg3 Ne2+なら負けのエンドゲームになるため、レヴィツキーは投了しました。',
    },
  },
  {
    // Botvinnik versus Capablanca, AVRO 1938
    id: 'botvinnik-capablanca-1938',
    year: 1938,
    players: { w: 'Botvinnik', b: 'Capablanca' },
    opening: 'd4 Nf6 c4 e6 Nc3 Bb4 e3 d5 a3 Bxc3+ bxc3 c5 cxd5 exd5 Bd3 O-O Ne2 b6 O-O Ba6 Bxa6 Nxa6 Bb2 Qd7 a4 Rfe8 Qd3 c4 Qc2 Nb8 Rae1 Nc6 Ng3 Na5 f3 Nb3 e4 Qxa4 e5 Nd7 Qf2 g6 f4 f5 exf6 Nxf6 f5 Rxe1 Rxe1 Re8 Re6 Rxe6 fxe6 Kg7 Qf4 Qe8 Qe5 Qe7',
    continuation: 'Ba3 Qxa3 Nh5+ gxh5 Qg5+ Kf8 Qxf6+ Kg8 e7 Qc1+ Kf2 Qc2+ Kg3 Qd3+ Kh4 Qe4+ Kxh5 Qe2+ Kh4 Qe4+ g4 Qe1+ Kh5',
    guesses: 4,
    lesson: {
      en: 'The bishop drew the blocking queen away from e7, and the knight tore open the king’s cover. In the rest of the game the white king walks to h5, where the checks run out and the e-pawn cannot be stopped.',
      zh: '弃象把负责拦兵的后引离 e7，弃马再撕开王前的掩护。在后续着法中，白王一路走到 h5，黑方再也无将可打，e 兵势不可挡。',
      fr: 'Le fou a attiré la dame loin du blocage en e7, et le cavalier a ouvert l’abri du roi. Dans la suite, le roi blanc marche jusqu’en h5, où les échecs s’épuisent, et rien n’arrête le pion e.',
      es: 'El alfil apartó a la dama del bloqueo en e7 y el caballo abrió el refugio del rey. En el resto de la partida el rey blanco camina hasta h5, donde se acaban los jaques, y nada detiene al peón e.',
      ja: 'ビショップがe7で道をふさぐクイーンを引き離し、ナイトがキングの囲いを崩しました。続きでは白キングがh5まで進むとチェックが尽き、eポーンを止められなくなります。',
    },
  },
  {
    // Game of the Century (chess)
    id: 'byrne-fischer-1956',
    year: 1956,
    players: { w: 'Byrne', b: 'Fischer' },
    opening: 'Nf3 Nf6 c4 g6 Nc3 Bg7 d4 O-O Bf4 d5 Qb3 dxc4 Qxc4 c6 e4 Nbd7 Rd1 Nb6 Qc5 Bg4 Bg5 Na4 Qa3 Nxc3 bxc3 Nxe4 Bxe7 Qb6 Bc4 Nxc3 Bc5 Rfe8+ Kf1',
    continuation: 'Be6 Bxb6 Bxc4+ Kg1 Ne2+ Kf1 Nxd4+ Kg1 Ne2+ Kf1 Nc3+ Kg1 axb6 Qb4 Ra4 Qxb6 Nxd1 h3 Rxa2 Kh2 Nxf2 Re1 Rxe1 Qd8+ Bf8 Nxe1 Bd5 Nf3 Ne4 Qb8 b5 h4 h5 Ne5 Kg7 Kg1 Bc5+ Kf1 Ng3+ Ke1 Bb4+ Kd1 Bb3+ Kc1 Ne2+ Kb1 Nc3+ Kc1 Rc2#',
    guesses: 9,
    lesson: {
      en: 'Discovered checks from knight and bishop won a rook, two bishops and a pawn for the queen. The white queen was no match for pieces that protected each other, and Fischer, aged 13, mated on move 41.',
      zh: '马和象配合的连续闪将，用后换来一车、双象和一兵。白后敌不过彼此保护的黑方各子，13 岁的 Fischer 在第 41 回合将杀。',
      fr: 'Les échecs à la découverte du cavalier et du fou ont rapporté une tour, deux fous et un pion pour la dame. La dame blanche ne pouvait rien contre des pièces qui se protégeaient entre elles, et Fischer, à 13 ans, a maté au 41e coup.',
      es: 'Los jaques a la descubierta de caballo y alfil ganaron una torre, dos alfiles y un peón a cambio de la dama. La dama blanca no pudo contra unas piezas que se protegían entre sí, y Fischer, con 13 años, dio mate en la jugada 41.',
      ja: 'ナイトとビショップによるディスカバードチェックの連続で、クイーンと引き換えにルーク、ビショップ2つ、ポーンを得ました。互いに守り合う黒の駒に白のクイーンは歯が立たず、13歳のフィッシャーが41手目で詰ませました。',
    },
  },
  {
    // Smothered mate: only the position before move 27 is published there.
    id: 'smothered-mate',
    year: 1990,
    players: { w: 'Timman', b: 'Short' },
    continuation: 'Nf7+ Kg8 Nh6+ Kh8 Qg8+ Rxg8 Nf7#',
    guesses: 4,
    lesson: {
      en: 'The double check from h6 drives the king back into the corner. The queen sacrifice then forces Black’s own rook onto the last escape square, and a lone knight gives mate.',
      zh: 'h6 的双将把王赶回角落，弃后再迫使黑方自己的车堵住最后一个逃生格，最后单马闷杀。',
      fr: 'L’échec double en h6 renvoie le roi dans le coin. Le sacrifice de dame force alors la tour noire à occuper la dernière case de fuite, et un cavalier seul donne le mat.',
      es: 'El jaque doble desde h6 devuelve al rey al rincón. El sacrificio de dama obliga entonces a la propia torre negra a ocupar la última casilla de escape, y un solo caballo da mate.',
      ja: 'h6からのダブルチェックでキングを隅へ追い返します。続くクイーンのサクリファイスで黒自身のルークが最後の逃げ道をふさぎ、ナイト1つで詰みます。',
    },
  },
  {
    // Kasparov's Immortal
    id: 'kasparov-topalov-1999',
    year: 1999,
    players: { w: 'Kasparov', b: 'Topalov' },
    opening: 'e4 d6 d4 Nf6 Nc3 g6 Be3 Bg7 Qd2 c6 f3 b5 Nge2 Nbd7 Bh6 Bxh6 Qxh6 Bb7 a3 e5 O-O-O Qe7 Kb1 a6 Nc1 O-O-O Nb3 exd4 Rxd4 c5 Rd1 Nb6 g3 Kb8 Na5 Ba8 Bh3 d5 Qf4+ Ka7 Rhe1 d4 Nd5 Nbxd5 exd5 Qd6',
    continuation: 'Rxd4 cxd4 Re7+ Kb6 Qxd4+ Kxa5 b4+ Ka4 Qc3 Qxd5 Ra7 Bb7 Rxb7 Qc4 Qxf6 Kxa3 Qxa6+ Kxb4 c3+ Kxc3 Qa1+ Kd2 Qb2+ Kd1 Bf1 Rd2 Rd7 Rxd7 Bxc4 bxc4 Qxh8 Rd3 Qa8 c3 Qa4+ Ke1 f4 f5 Kc1 Rd2 Qa7',
    // 28.Ra7 was stronger than 28.Qc3.
    guesses: 4,
    lesson: {
      en: 'Black took the first rook and could not take the second. From there the king was driven from a7 all the way to d1. Watch the rest for 36.Bf1 and 37.Rd7, the moves that decided the game.',
      zh: '黑方吃了第一个车，却不能吃第二个。此后黑王从 a7 一路被赶到 d1。看后续时，留意决定胜负的 36.Bf1 和 37.Rd7。',
      fr: 'Les Noirs ont pris la première tour, mais ne pouvaient pas prendre la seconde. Leur roi a ensuite été chassé de a7 jusqu’en d1. Regardez la suite pour 36.Bf1 et 37.Rd7, les coups décisifs.',
      es: 'Las negras capturaron la primera torre, pero no podían capturar la segunda. Después su rey fue perseguido desde a7 hasta d1. Mira el resto para ver 36.Bf1 y 37.Rd7, las jugadas decisivas.',
      ja: '黒は1つ目のルークを取りましたが、2つ目は取れませんでした。その後キングはa7からd1まで追い立てられます。続きでは、勝負を決めた36.Bf1と37.Rd7に注目しましょう。',
    },
  },
];

export const getFamousGame = (id: string): FamousGame | undefined =>
  FAMOUS_GAMES.find((game) => game.id === id);
