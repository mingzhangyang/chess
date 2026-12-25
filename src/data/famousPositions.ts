// Practice positions for single-player mode. Pure data: no chess.js import, so
// the eagerly loaded lobby can list them without pulling in the chess engine.
// tests/client/famousPositions.test.ts proves every FEN against its published
// record or diagram; add a record or diagram there for any new entry.
import type { AppLanguage } from '../i18n/language';

export const FAMOUS_POSITION_CATEGORIES = ['endgame', 'tactic', 'game'] as const;
export type FamousPositionCategory = (typeof FAMOUS_POSITION_CATEGORIES)[number];

export type LocalizedText = Record<AppLanguage, string>;

export interface FamousPosition {
  /** Stable key stored in saved games: never rename or reuse one. */
  id: string;
  category: FamousPositionCategory;
  name: LocalizedText;
  /** One sentence telling the player what to achieve. */
  goal: LocalizedText;
  fen: string;
  /** The side the position is set up for; it is the side to move in `fen`. */
  playerColor: 'w' | 'b';
  /** Players and year, or the theory's name, with where to check it. */
  source: string;
}

export const FAMOUS_POSITIONS: readonly FamousPosition[] = [
  {
    id: 'kpk-key-squares',
    category: 'endgame',
    name: {
      en: 'King and pawn vs king: key squares',
      zh: '王兵对王：关键格',
      fr: 'Roi et pion contre roi : cases clés',
      es: 'Rey y peón contra rey: casillas clave',
      ja: 'キングとポーン対キング：キースクエア',
    },
    goal: {
      en: 'White to move and win: bring your king in front of the pawn.',
      zh: '白方先行取胜：把王走到兵的前方。',
      fr: 'Les Blancs jouent et gagnent : amenez votre roi devant le pion.',
      es: 'Juegan blancas y ganan: coloca tu rey delante del peón.',
      ja: '白番で勝利：キングをポーンの前に進めましょう。',
    },
    fen: '4k3/8/3K4/3P4/8/8/8/8 w - - 0 1',
    playerColor: 'w',
    source: 'King and pawn endgame theory; diagram in "Opposition (chess)", Wikipedia',
  },
  {
    id: 'reti-1921',
    category: 'endgame',
    name: {
      en: "Réti's drawing study (1921)",
      zh: '雷蒂的和棋研究（1921）',
      fr: "L'étude de Réti (1921)",
      es: 'El estudio de Réti (1921)',
      ja: 'レティの引き分け研究（1921年）',
    },
    goal: {
      en: 'White to move and draw: your king must stop the h-pawn and still help your own pawn.',
      zh: '白方先行求和：白王既要拦住 h 兵，又要接应自己的兵。',
      fr: 'Les Blancs jouent et font nulle : votre roi doit arrêter le pion h tout en soutenant votre propre pion.',
      es: 'Juegan blancas y hacen tablas: tu rey debe frenar el peón h y, a la vez, apoyar a tu propio peón.',
      ja: '白番で引き分け：キングでhポーンを止めつつ、自分のポーンも支えましょう。',
    },
    fen: '7K/8/k1P5/7p/8/8/8/8 w - - 0 1',
    playerColor: 'w',
    source: 'Richard Réti, endgame study, 1921; "Réti endgame study", Wikipedia',
  },
  {
    id: 'rook-lucena',
    category: 'endgame',
    name: {
      en: 'Lucena position',
      zh: '卢塞纳局面',
      fr: 'Position de Lucena',
      es: 'Posición de Lucena',
      ja: 'ルセナ・ポジション',
    },
    goal: {
      en: 'White to move and win: build a bridge with your rook to shield the king from checks.',
      zh: '白方先行取胜：用车搭“桥”，让王避开连续将军。',
      fr: 'Les Blancs jouent et gagnent : construisez un pont avec la tour pour protéger le roi des échecs.',
      es: 'Juegan blancas y ganan: construye un puente con la torre para proteger al rey de los jaques.',
      ja: '白番で勝利：ルークで「ブリッジ」を作り、キングをチェックから守りましょう。',
    },
    fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1',
    playerColor: 'w',
    source: 'Lucena position, rook endgame theory; "Lucena position", Wikipedia',
  },
  {
    id: 'rook-philidor',
    category: 'endgame',
    name: {
      en: 'Philidor position',
      zh: '菲利多尔局面',
      fr: 'Position de Philidor',
      es: 'Posición de Philidor',
      ja: 'フィリドール・ポジション',
    },
    goal: {
      en: 'Black to move and draw: keep your rook on the third rank until the pawn advances, then check from behind.',
      zh: '黑方先行求和：让车守在己方第三横线，等兵前进后再从后方将军。',
      fr: "Les Noirs jouent et font nulle : gardez la tour sur la troisième rangée jusqu'à l'avance du pion, puis donnez échec par derrière.",
      es: 'Juegan negras y hacen tablas: mantén la torre en la tercera fila hasta que avance el peón y luego da jaque por detrás.',
      ja: '黒番で引き分け：ポーンが進むまでルークを3段目に置き、その後は後ろからチェックしましょう。',
    },
    fen: '4k3/7R/1r6/5K2/4P3/8/8/8 b - - 0 1',
    playerColor: 'b',
    source: 'Philidor position (analysed by Philidor, 1777); "Philidor position", Wikipedia',
  },
  {
    id: 'rook-vancura',
    category: 'endgame',
    name: {
      en: 'Vančura position',
      zh: 'Vančura 局面',
      fr: 'Position de Vančura',
      es: 'Posición de Vančura',
      ja: 'Vančura ポジション',
    },
    goal: {
      en: 'Black to move and draw: attack the pawn with your rook from the side, far away, so the white king finds no cover from checks.',
      zh: '黑方先行求和：用车从远处侧面攻击兵，让白王找不到躲避将军的掩护。',
      fr: "Les Noirs jouent et font nulle : attaquez le pion de loin avec la tour, par le côté, pour que le roi blanc ne trouve aucun abri contre les échecs.",
      es: 'Juegan negras y hacen tablas: ataca el peón con la torre desde lejos y por el lateral, para que el rey blanco no halle refugio ante los jaques.',
      ja: '黒番で引き分け：ルークを遠くの横からポーンに当て続け、白キングがチェックを避ける隠れ場所を作らせないようにしましょう。',
    },
    fen: 'R7/6k1/P4r2/8/2K5/8/8/8 b - - 0 1',
    playerColor: 'b',
    source: 'Vančura position (Josef Vančura, published 1924); "Rook and pawn versus rook endgame", Wikipedia',
  },
  {
    id: 'greek-gift',
    category: 'tactic',
    name: {
      en: 'Greek gift sacrifice',
      zh: '希腊礼物弃象',
      fr: 'Le cadeau grec',
      es: 'El regalo griego',
      ja: 'ギリシャの贈り物',
    },
    goal: {
      en: 'White to move: sacrifice a bishop on h7 to expose the king, then bring the knight and queen into the attack.',
      zh: '白方先行：在 h7 弃象撕开王翼，再调马和后发动进攻。',
      fr: "Les Blancs jouent : sacrifiez un fou en h7 pour dévoiler le roi, puis lancez le cavalier et la dame à l'attaque.",
      es: 'Juegan blancas: sacrifica un alfil en h7 para desnudar al rey y lanza después el caballo y la dama al ataque.',
      ja: '白番：h7でビショップを捨ててキングを露わにし、ナイトとクイーンで攻めましょう。',
    },
    fen: 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 5 7',
    playerColor: 'w',
    source: 'Greek gift sacrifice, tactical pattern; "Greek gift sacrifice", Wikipedia',
  },
  {
    id: 'legal-mate',
    category: 'tactic',
    name: {
      en: "Légal's mate (Légal vs Saint Brie, 1750)",
      zh: 'Légal 杀法（Légal 对 Saint Brie，1750）',
      fr: 'Le mat de Légal (Légal – Saint Brie, 1750)',
      es: 'El mate de Légal (Légal – Saint Brie, 1750)',
      ja: 'レガールの詰み（Légal 対 Saint Brie、1750年）',
    },
    goal: {
      en: 'White to move: Black has just taken your queen. Find the checkmate in two.',
      zh: '白方先行：黑方刚吃掉了你的后。找出两步杀。',
      fr: 'Les Blancs jouent : les Noirs viennent de prendre votre dame. Trouvez le mat en deux coups.',
      es: 'Juegan blancas: las negras acaban de capturar tu dama. Encuentra el mate en dos.',
      ja: '白番：黒があなたのクイーンを取りました。2手で詰ませましょう。',
    },
    fen: 'rn1qkbnr/ppp2p1p/3p2p1/4N3/2B1P3/2N5/PPPP1PPP/R1BbK2R w KQkq - 0 6',
    playerColor: 'w',
    source: 'Légal – Saint Brie, Paris 1750; "Légal Trap", Wikipedia',
  },
  {
    id: 'smothered-mate',
    category: 'tactic',
    name: {
      en: "Smothered mate (Philidor's legacy)",
      zh: '闷杀（菲利多尔遗产）',
      fr: 'Mat étouffé (legs de Philidor)',
      es: 'Mate ahogado (legado de Philidor)',
      ja: 'スマザード・メイト（フィリドールの遺産）',
    },
    goal: {
      en: 'White to move: mate in four with a knight check, a queen sacrifice and a smothered mate.',
      zh: '白方先行：四步杀——先马将军，再弃后，最后闷杀。',
      fr: 'Les Blancs jouent : mat en quatre coups avec un échec de cavalier, un sacrifice de dame et un mat étouffé.',
      es: 'Juegan blancas: mate en cuatro con un jaque de caballo, un sacrificio de dama y un mate ahogado.',
      ja: '白番：ナイトのチェック、クイーンのサクリファイス、スマザード・メイトで4手詰め。',
    },
    fen: '4r2k/2pRP1pp/2p5/p4pN1/2Q3n1/q5P1/P3PP1P/6K1 w - - 0 27',
    playerColor: 'w',
    source: 'Jan Timman – Nigel Short, Tilburg 1990 (before 27.Nf7+); "Smothered mate", Wikipedia',
  },
  {
    id: 'byrne-fischer-1956',
    category: 'game',
    name: {
      en: 'Byrne vs Fischer, 1956 (Game of the Century)',
      zh: 'Byrne 对 Fischer，1956（世纪之战）',
      fr: 'Byrne – Fischer, 1956 (la partie du siècle)',
      es: 'Byrne – Fischer, 1956 (la partida del siglo)',
      ja: 'Byrne 対 Fischer、1956年（世紀の一局）',
    },
    goal: {
      en: "Black to move: don't save the queen — find Fischer's stunning counterattack.",
      zh: '黑方先行：别急着保后——找出费舍尔那记惊人的反击。',
      fr: 'Les Noirs jouent : ne sauvez pas la dame — trouvez la contre-attaque stupéfiante de Fischer.',
      es: 'Juegan negras: no salves la dama; encuentra el asombroso contraataque de Fischer.',
      ja: '黒番：クイーンを守らずに、フィッシャーの驚くべき反撃を見つけましょう。',
    },
    fen: 'r3r1k1/pp3pbp/1qp3p1/2B5/2BP2b1/Q1n2N2/P4PPP/3R1K1R b - - 3 17',
    playerColor: 'b',
    source: 'Donald Byrne – Robert J. Fischer, Third Rosenwald Trophy, New York 1956 (after 17.Kf1)',
  },
  {
    id: 'immortal-1851',
    category: 'game',
    name: {
      en: 'Anderssen vs Kieseritzky, 1851 (Immortal Game)',
      zh: 'Anderssen 对 Kieseritzky，1851（不朽之局）',
      fr: 'Anderssen – Kieseritzky, 1851 (la Partie immortelle)',
      es: 'Anderssen – Kieseritzky, 1851 (la Inmortal)',
      ja: 'Anderssen 対 Kieseritzky、1851年（不滅の局）',
    },
    goal: {
      en: 'White to move, after sacrificing both rooks and a bishop: find the queen sacrifice that forces mate in two.',
      zh: '白方先行（已弃两车一象）：找出弃后并在两步内将杀的着法。',
      fr: 'Les Blancs jouent, après avoir sacrifié deux tours et un fou : trouvez le sacrifice de dame qui force le mat en deux coups.',
      es: 'Juegan blancas, tras sacrificar las dos torres y un alfil: encuentra el sacrificio de dama que fuerza el mate en dos.',
      ja: '白番（ルーク2枚とビショップを捨てた後）：クイーンを捨てて2手で詰ませましょう。',
    },
    fen: 'r1bk2nr/p2p1pNp/n2B4/1p1NP2P/6P1/3P1Q2/P1P1K3/q5b1 w - - 1 22',
    playerColor: 'w',
    source: 'Adolf Anderssen – Lionel Kieseritzky, London 1851 (after 21...Kd8, in the commonly published mating continuation)',
  },
  {
    id: 'evergreen-1852',
    category: 'game',
    name: {
      en: 'Anderssen vs Dufresne, 1852 (Evergreen Game)',
      zh: 'Anderssen 对 Dufresne，1852（常青之局）',
      fr: 'Anderssen – Dufresne, 1852 (la Partie toujours verte)',
      es: 'Anderssen – Dufresne, 1852 (la Siempreviva)',
      ja: 'Anderssen 対 Dufresne、1852年（エバーグリーン・ゲーム）',
    },
    goal: {
      en: "White to move: find the shattering rook sacrifice that rips open Black's position.",
      zh: '白方先行：找出撕裂黑方阵地的弃车妙着。',
      fr: 'Les Blancs jouent : trouvez le sacrifice de tour fracassant qui déchire la position noire.',
      es: 'Juegan blancas: encuentra el demoledor sacrificio de torre que desgarra la posición negra.',
      ja: '白番：黒陣を打ち砕くルークのサクリファイスを見つけましょう。',
    },
    fen: '1r2k1r1/pbppnp1p/1bn2P2/8/Q7/B1PB1q2/P4PPP/3RR1K1 w - - 0 20',
    playerColor: 'w',
    source: 'Adolf Anderssen – Jean Dufresne, 1852 (after 19...Qxf3)',
  },
  {
    id: 'opera-1858',
    category: 'game',
    name: {
      en: 'Morphy vs the Duke and the Count, 1858 (Opera Game)',
      zh: 'Morphy 对公爵与伯爵，1858（歌剧院之局）',
      fr: "Morphy contre le duc et le comte, 1858 (la Partie de l'Opéra)",
      es: 'Morphy contra el duque y el conde, 1858 (la partida de la Ópera)',
      ja: 'Morphy 対 公爵と伯爵、1858年（オペラ・ゲーム）',
    },
    goal: {
      en: 'White to move: sacrifice your queen to deliver checkmate in two.',
      zh: '白方先行：弃后，两步杀。',
      fr: 'Les Blancs jouent : sacrifiez la dame et matez en deux coups.',
      es: 'Juegan blancas: sacrifica la dama y da mate en dos.',
      ja: '白番：クイーンを捨てて2手で詰ませましょう。',
    },
    fen: '4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16',
    playerColor: 'w',
    source: 'Paul Morphy – Duke of Brunswick and Count Isouard, Paris 1858 (after 15...Nxd7)',
  },
  {
    id: 'lasker-bauer-1889',
    category: 'game',
    name: {
      en: 'Lasker vs Bauer, 1889 (double bishop sacrifice)',
      zh: 'Lasker 对 Bauer，1889（双象弃子）',
      fr: 'Lasker – Bauer, 1889 (double sacrifice de fous)',
      es: 'Lasker – Bauer, 1889 (doble sacrificio de alfiles)',
      ja: 'Lasker 対 Bauer、1889年（ダブル・ビショップ・サクリファイス）',
    },
    goal: {
      en: 'White to move: sacrifice a bishop on h7 to open the black king — the famous double bishop sacrifice.',
      zh: '白方先行：在 h7 弃象撕开黑王——著名的双象弃子。',
      fr: 'Les Blancs jouent : sacrifiez un fou en h7 pour ouvrir le roi noir — le célèbre double sacrifice de fous.',
      es: 'Juegan blancas: sacrifica un alfil en h7 para abrir al rey negro: el célebre doble sacrificio de alfiles.',
      ja: '白番：h7でビショップを捨てて黒キングを開きましょう——有名なダブル・ビショップ・サクリファイスです。',
    },
    fen: 'r4rk1/1b2bppp/ppq1p3/2ppB2n/5P2/1P1BP3/P1PPQ1PP/R4RK1 w - - 0 15',
    playerColor: 'w',
    source: 'Emanuel Lasker – Johann Bauer, Amsterdam 1889 (after 14...Nxh5)',
  },
  {
    id: 'rotlewi-rubinstein-1907',
    category: 'game',
    name: {
      en: "Rotlewi vs Rubinstein, 1907 (Rubinstein's Immortal)",
      zh: 'Rotlewi 对 Rubinstein，1907（鲁宾斯坦不朽之局）',
      fr: "Rotlewi – Rubinstein, 1907 (l'Immortelle de Rubinstein)",
      es: 'Rotlewi – Rubinstein, 1907 (la Inmortal de Rubinstein)',
      ja: 'Rotlewi 対 Rubinstein、1907年（ルビンシュタインの不滅の局）',
    },
    goal: {
      en: "Black to move: your queen is attacked. Leave her there and overload White's defenders.",
      zh: '黑方先行：你的后正被攻击。别管它，让白方的防守子力顾此失彼。',
      fr: 'Les Noirs jouent : votre dame est attaquée. Laissez-la en prise et surchargez les défenseurs blancs.',
      es: 'Juegan negras: tu dama está atacada. Déjala ahí y sobrecarga a los defensores blancos.',
      ja: '黒番：クイーンが狙われています。そのままにして、白の守り駒に負担をかけましょう。',
    },
    fen: '2rr2k1/1b3ppp/pb2p3/1p2P3/1P2BPnq/P1N3P1/1B2Q2P/R4R1K b - - 0 22',
    playerColor: 'b',
    source: 'Gersz Rotlewi – Akiba Rubinstein, Łódź 1907 (after 22.g3); "Rotlewi versus Rubinstein", Wikipedia',
  },
  {
    id: 'reti-tartakower-1910',
    category: 'game',
    name: {
      en: 'Réti vs Tartakower, 1910 (double check)',
      zh: 'Réti 对 Tartakower，1910（双将妙杀）',
      fr: 'Réti – Tartakower, 1910 (échec double)',
      es: 'Réti – Tartakower, 1910 (jaque doble)',
      ja: 'Réti 対 Tartakower、1910年（ダブルチェック）',
    },
    goal: {
      en: 'White to move: sacrifice your queen, then mate in three with the help of a double check.',
      zh: '白方先行：弃后，再借助双将，三步杀。',
      fr: "Les Blancs jouent : sacrifiez la dame et matez en trois coups à l'aide d'un échec double.",
      es: 'Juegan blancas: sacrifica la dama y da mate en tres con ayuda de un jaque doble.',
      ja: '白番：クイーンを捨て、ダブルチェックを使って3手で詰ませましょう。',
    },
    fen: 'rnb1kb1r/pp3ppp/2p5/4q3/4n3/3Q4/PPPB1PPP/2KR1BNR w kq - 0 9',
    playerColor: 'w',
    source: 'Richard Réti – Savielly Tartakower, Vienna 1910 (after 8...Nxe4). The first reports end with 10.Bg5+ Resigns, later ones with the mate; "Réti v Tartakower, Vienna, 1910", Edward Winter',
  },
  {
    id: 'levitsky-marshall-1912',
    category: 'game',
    name: {
      en: 'Levitsky vs Marshall, 1912 (Gold Coins Game)',
      zh: 'Levitsky 对 Marshall，1912（金币之局）',
      fr: "Levitsky – Marshall, 1912 (la partie des pièces d'or)",
      es: 'Levitsky – Marshall, 1912 (la partida de las monedas de oro)',
      ja: 'Levitsky 対 Marshall、1912年（金貨の一局）',
    },
    goal: {
      en: "Black to move: take the bishop on h3, then find Marshall's queen move to a square where she can be captured in three ways.",
      zh: '黑方先行：先吃掉 h3 的象，再找出 Marshall 的那步后——落在有三种吃法的格子上。',
      fr: 'Les Noirs jouent : prenez le fou h3, puis trouvez le coup de dame de Marshall, sur une case où elle peut être prise de trois façons.',
      es: 'Juegan negras: captura el alfil de h3 y encuentra la jugada de dama de Marshall, a una casilla donde se la puede capturar de tres maneras.',
      ja: '黒番：h3のビショップを取り、続いて3通りの取り方があるマスへ進むマーシャルのクイーンの手を見つけましょう。',
    },
    fen: '5rk1/pp4pp/4p2r/4R1Q1/3n4/2q4B/P1P2PPP/5RK1 b - - 6 22',
    playerColor: 'b',
    source: 'Stepan Levitsky – Frank Marshall, Breslau 1912 (after 22.Qg5); "Levitsky versus Marshall", Wikipedia',
  },
  {
    id: 'botvinnik-capablanca-1938',
    category: 'game',
    name: {
      en: 'Botvinnik vs Capablanca, 1938 (AVRO tournament)',
      zh: 'Botvinnik 对 Capablanca，1938（AVRO 大赛）',
      fr: 'Botvinnik – Capablanca, 1938 (tournoi AVRO)',
      es: 'Botvinnik – Capablanca, 1938 (torneo AVRO)',
      ja: 'Botvinnik 対 Capablanca、1938年（AVRO大会）',
    },
    goal: {
      en: 'White to move: lure the black queen away from e7 so that your e-pawn decides the game.',
      zh: '白方先行：把黑后从 e7 引开，让你的 e 兵决定胜负。',
      fr: 'Les Blancs jouent : attirez la dame noire loin de e7 pour que votre pion e décide de la partie.',
      es: 'Juegan blancas: aleja a la dama negra de e7 para que tu peón e decida la partida.',
      ja: '白番：黒のクイーンをe7から引き離し、eポーンで勝負を決めましょう。',
    },
    fen: '8/p3q1kp/1p2Pnp1/3pQ3/2pP4/1nP3N1/1B4PP/6K1 w - - 5 30',
    playerColor: 'w',
    source: 'Mikhail Botvinnik – José Raúl Capablanca, AVRO tournament, Rotterdam 1938 (after 29...Qe7); "Botvinnik versus Capablanca, AVRO 1938", Wikipedia',
  },
  {
    id: 'kasparov-topalov-1999',
    category: 'game',
    name: {
      en: "Kasparov vs Topalov, 1999 (Kasparov's Immortal)",
      zh: 'Kasparov 对 Topalov，1999（卡斯帕罗夫不朽之局）',
      fr: "Kasparov – Topalov, 1999 (l'Immortelle de Kasparov)",
      es: 'Kasparov – Topalov, 1999 (la Inmortal de Kasparov)',
      ja: 'Kasparov 対 Topalov、1999年（カスパロフの不滅の局）',
    },
    goal: {
      en: 'White to move: sacrifice a rook to drag the black king into the open.',
      zh: '白方先行：弃车，把黑王引到毫无遮挡的地方。',
      fr: 'Les Blancs jouent : sacrifiez une tour pour attirer le roi noir à découvert.',
      es: 'Juegan blancas: sacrifica una torre para arrastrar al rey negro a campo abierto.',
      ja: '白番：ルークを捨てて、黒キングを守りのない場所へ引きずり出しましょう。',
    },
    fen: 'b2r3r/k4p1p/p2q1np1/NppP4/3p1Q2/P4PPB/1PP4P/1K1RR3 w - - 1 24',
    playerColor: 'w',
    source: 'Garry Kasparov – Veselin Topalov, Wijk aan Zee 1999 (after 23...Qd6); "Kasparov\'s Immortal", Wikipedia',
  },
];

export const getFamousPosition = (id: string | undefined): FamousPosition | undefined =>
  id === undefined ? undefined : FAMOUS_POSITIONS.find((position) => position.id === id);
