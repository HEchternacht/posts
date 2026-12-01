ASSETS — people, props, places. Reuse first (node posts.mjs lib <words>): a close match + a color change beats a new build.
  node posts.mjs asset new <character|prop|set> <id> [--from <id>] --project <project>   → projects/<project>/custom/<kind>s/<id>/<kind>.yaml
  node posts.mjs asset build <type> <id> --project <project>                            → .blend + thumb.png → LOOK, adjust, rebuild
  node posts.mjs asset show <type> <id> [--project <project>]                           → print its yaml
Ids: lowercase, digits, _. Always name, tags (English + Portuguese), a one-line description. Animals are props.

character.yaml (look only; the rig, walk, talk and gestures come free):
  name: "Ana (barista)"
  tags: [person, woman, mulher, barista]
  description: "Young barista, ponytail, green apron"
  look:
    skin: "#d9a07a"        # #f0c8a8 #e0b08f #d9a07a #c68863 #a86b48 #8d5a3b #5e3b26
    hair: { style: ponytail, color: "#5a3420" }   # wild short long bun ponytail curly buzz bald
    beard: none            # none full mustache goatee
    brows: friendly        # friendly flat angry
    glasses: false
    hat: none              # none cap beanie bowler
    top: apron             # jacket sweater tshirt apron dress
    bottom: pants          # pants skirt
    hold: cup              # pointer cup book phone none (right hand, always)
    belly: 0.1             # 0..1
    height: 0.94           # 0.85..1.1
    colors: { top: "#f2efe6", shirt: .., tie: none, pants: .., shoes: .., patch: .., apron: .., accent: .., hat: .. }

prop.yaml (metres; the floor is z 0, the front faces -y):
  name: "Street lamp"
  tags: [street lamp, poste]
  description: "4 m street lamp, warm light"
  parts:
    - { shape: cylinder, size: [0.12, 4.0], at: [0, 0, 2.0], color: "#2d3436" }
    - { shape: box, size: [0.34, 0.2, 0.03], at: [0.62, 0, 3.84], color: "#ffe9a8", glow: 10 }
  lights:
    - { at: [0.62, 0, 3.6], power: 400, color: "#ffcf8a" }   # kind: point|spot|area, size
- shape: box cylinder cone sphere wedge torus plane pie text. size [x, y, z] (round: [d, h]). at = the centre (omitted = on the floor).
- rot [x°, y°, z°] · color hex or a name (wood metal glass grass asphalt concrete brick leaf…) · glow (screens 2, bulbs 8-10)
- top (taper) · segs 6-12 · mirror: x|y|xy · array: {count: 4, step: [0.3, 0, 0]} · rough / metal 0..1 · alpha
- screen: spores | "#hex" | off | a media path.
- An imported model: model: car.glb + height: 1.4 (over 8000 faces gets decimated). 3-8 parts. Real sizes: table 0.75 m, door 2.1 m, person 1.75 m.
- Moving parts: group: <g> on parts + pivots: { <g>: { at: [x, y, z], spin: 1 } }.

set.yaml:
  name: "Café"
  tags: [cafe, cafeteria]
  description: "Cosy café, counter at the back"
  kind: interior           # interior | exterior
  size: [9, 6]
  floor: { color: "#8b5a3c" }
  walls: { color: "#e9d8b8", height: 3.2 }
  lighting: interior
  items:
    - { asset: counter, at: [0.4, 4.6] }
    - { asset: table, at: [3.1, 2.2], id: mesa, rot: -90 }
    - { asset: street_lamp, at: [-4, 2.8], repeat: { count: 3, step: [4, 0] } }
  marks: { left: [-0.8, 1.6], right: [0.8, 1.6], counter: [0.4, 3.6] }
- People stand at y ≈ 1.5, x -1.5..1.5: keep it clear. Interesting things behind (y 3-6) and at the sides (|x| 2.5-4).
- Interior back wall at y = depth. Street: sidewalk y 1.5, road y 5.5, buildings y 13. asset build <set> builds its props too.
