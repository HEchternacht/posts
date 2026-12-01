# Por que os aviões atrasam? — shots.md (EXAMPLE: follow the pattern, not the content)

<!-- What a shots.md must have:
  GLOBAL — every person, place, prop, sound, picture/chart/animation once, with an id, a description and its source:
           exists (library id) / make / download (where) / adapt (from what). Plus the mood.
  TAKES  — one block per take (a take = one camera setup; a cut = a new take). Every take has:
           camera (shot size, angle, lens, move, framing at start → end), each actor (position, facing, what they do
           while talking AND while listening: head, hands, looks, points, walks), background + extras, the exact line,
           the word each action starts on (cue), pop-ups (what, where on screen, in/out), sounds, intent,
           and [risky → fallback] where needed. Keep continuity notes (hair, props, positions). -->

## GLOBAL

cast:
  leo    — 30s, tired traveller, wrinkled light-blue shirt, backpack, messy brown hair, deadpan   [exists: lib traveller → recolor shirt]
  maria  — 40s, airline ground supervisor, navy uniform, radio on belt, coffee cup, calm/ironic   [make: from lib office_woman + uniform]
extras:
  6–10 passengers (sitting, queuing, on phones), 1 kid asleep on a suitcase, 1 cleaner with cart (callback in T9)   [exists: lib crowd pack]
places:
  gate   — inside, noon sun through floor-to-ceiling windows, blue sky + parked planes outside, rows of seats, counter,
           departures board, plants, trash bins, posters   [make: from lib office + window wall + counter + seats]
  wc     — inside, dirty white tiles, mirror, 3 stalls, sink, flickering fluorescent light, paper towels on floor   [make]
props: suitcase x5, backpack, coffee cup, radio, cleaning cart, departures board (screen texture)   [exists / make board]
pictures:
  board_photo — real photo of a packed departures board   [download: Wikimedia Commons]
  congonhas_photo — Congonhas airport terminal, crowded   [find image "Congonhas airport terminal"]
  anac_logo — ANAC logo (source credit)   [web: Wikipedia]
  weather_board_photo — real "DELAYED weather" board   [find image "flight delayed board"]
  sunny_meme — man staring at a perfect sunny sky (meme)   [web search]
  brasilia_storm — storm clouds over Brasília airport   [find image "Brasilia airport storm"]
  b737_rain — Boeing 737 parked in the rain   [find image "Boeing 737 rain apron"]
  pilot_photo, ground_truck, control_tower — three quick photos for the list of causes   [find image each]
  airplane_poster — "Airplane!" (1980) movie poster   [web: Wikipedia / TMDB]
  guarulhos_queue — long check-in queue at Guarulhos   [find image "Guarulhos airport queue"]
  final_destination_poster — the Final Destination (Premonição) movie poster   [download: TMDB / Wikipedia]
  refuel_photo — real photo of ground crew refuelling a plane   [download: Wikimedia Commons]
  dominoes_clip — short clip of real dominoes falling   [download: Pexels / Pixabay]
  brazil_map  — map of Brazil with POA, GRU, BSB   [make: Remotion map widget]
  causes_chart — bar chart: previous flight 40, weather 25, airline 20, airport 15 (research.yaml)   [make: widget bar]
animations:
  domino_planes — planes as dominoes falling along the map route   [make: new Remotion widget DominoPlanes.tsx]
  turnaround    — clock spinning + tiny workers around a plane   [make: new Remotion widget, risky → fallback: big "40 min" + clock icon]
sounds: airport_ambience, announcement_ding, crowd_murmur, whoosh, pop, flush, tap_water, light_buzz, domino_clack   [download: freesound CC0]
mood: deadpan comedy + real data. Leo never reacts; the world is chaotic around him. Fast cuts (≤4 s).

## SCENE 1 — gate

T1  camera: wide, eye level, lens 24, slow push-in; start = whole gate, end = leo medium-wide center
    leo: center, sitting on a seat, backpack on lap, looking at the board
    bg: board flips to all DELAYED; extras sigh, kid asleep on suitcase (left), cleaner pushes cart right→left
    pop-up: congonhas_photo (full width behind, top half, in on start) + stat — 5 plane icons, one turns red, "1 em 5" over it + anac_logo small (out after 2.5 s)
    sound: airport_ambience (bed), board flip clacks, pop on the text
    intent: HOOK — the number in the first second

T2  camera: medium close leo, static, lens 50
    line (leo): "Um em cada cinco voos atrasa. Eu estou sempre nesse um."
    leo: turns head from board to camera on "Um"; tiny shrug on "sempre"
    pop-up: board_photo, right side, in on "atrasa" with whoosh, out after the line
    intent: the joke + first image

T3  camera: medium leo, profile from the window side
    leo: turns his head to the window on the cut-in (the look motivates the cut)
    cue: cut on the head turn
    intent: TV-show cut — he looks, we cut

T4  camera: POV through the window, wide, lens 35, slight pan; perfect blue sky, planes parked
    line (leo, off screen): "E o motivo oficial? Mau tempo."
    pop-ups: weather_board_photo (left, in on "oficial"), then sunny_meme (right, in on "tempo"), both out at the cut
    sound: bird chirp on "tempo" (irony), pop on each picture
    intent: contradiction, shown not told

## SCENE 2 — gate

T5  camera: two-shot, medium-wide, lens 35; maria enters frame left, stops facing leo (3/4 to camera)
    maria: walks in, radio in left hand, coffee in right; stops at "Brasília"
    leo: stands up as she arrives, looks at her while she talks
    line (maria): "O tempo está ruim... em Brasília. O seu avião ainda está lá."
    pop-ups: brasilia_storm (top-left, in on "Brasília"), b737_rain (top-right, in on "avião"), out together after the line
    bg: queue at the counter, extras on phones
    line (maria, continues): "É tipo Premonição: um acidente puxa o outro."
    pop-up: final_destination_poster, left of maria, in on "Premonição" with whoosh, out after 2 s
    intent: the expert arrives + a movie comparison

T6  camera: same two-shot, slow push-in
    pop-up: brazil_map between them (center), plane icon flies POA → GRU → BSB, each city turns red on arrival
    maria: points at the map on "seis"; leo follows her finger with his head
    line (maria): "Cada avião faz até seis voos por dia. Atrasou o primeiro, atrasa todos."
    animation: domino_planes along the route, starts on "Atrasou", one clack per plane (domino_clack)
    intent: the core explanation, animated, actors interacting with it

T7  camera: close leo, static
    leo: watches the dominoes fall (eyes left→right), then looks into the lens; one slow blink
    intent: reaction beat

T8  camera: medium maria, slight low angle
    pop-up: causes_chart, left side, bars grow one by one; the "40%" bar highlighted
    before the chart: pilot_photo, ground_truck, control_tower pop in one after another (0.5 s each, a row at the top), then slide away
    maria: gestures at the chart on "metade"
    line (maria): "Quase metade dos atrasos é só o voo anterior atrasado."
    the "40%" bar glows and a small plane icon sits on it
    intent: the key number, readable without sound

## SCENE 3 — wc

T9  camera: over-the-shoulder into the mirror, lens 35
    leo: washes face at the sink; hair still messy (continuity)
    sound: tap_water, light_buzz, flush from stall 2 at 0.8 s, light flicker
    hold 1.5 s, no line
    intent: breather, change of place

T10 camera: mirror reflection, medium close, slow push-in until the mirror fills the frame
    line (leo): "Turbulência é só o avião sendo honesto."
    pop-up: airplane_poster in the mirror corner on "honesto" (movie comparison), out after 1.5 s
    then pop-up IN the mirror surface: refuel_photo + turnaround animation with a "40 min" clock   [risky → fallback: cut to a full-screen slide with the same]
    line (leo): "Quarenta minutos. Eu levo mais que isso pra achar o portão."
    leo: talks to his reflection, straight face; dries face on "portão"
    intent: second number, joke as the button

## SCENE 4 — gate

T11 camera: medium maria, static
    line (maria): "Então, se o seu voo atrasar com céu azul... olha pro voo anterior."
    pop-ups: guarulhos_queue (left, in on "atrasar"), dominoes_clip (real dominoes falling, right, in on "anterior")
    intent: TAKEAWAY

T12 camera: wide, lens 24
    bg: the cleaner from T1 bumps the first of 5 suitcases standing in a line — they fall like dominoes (domino_clack x5)
    leo: in the foreground, doesn't blink
    intent: CALLBACK to the domino idea

T13 camera: close leo, looks into the lens
    line (leo): "E você? Qual foi o seu pior atraso? Conta aí."
    leo: tiny eyebrow raise on "você"
    sound: ambience fades out
    intent: question to the viewer → end
