'use strict';
// Ingrédients proposés. Format : "nom" ou "nom: autre mot, autre mot".
// Les autres mots aident à reconnaître l'ingrédient dans le nom ou les catégories d'un produit.
const INGREDIENTS = `
lait: lait, lait demi ecreme, lait entier, lait ecreme
lait de coco
boisson végétale: lait d'amande, lait d'avoine, lait de soja, boisson vegetale, boisson au soja
crème fraîche: creme fraiche, creme epaisse, creme
crème liquide: creme liquide, creme fluide, creme entiere liquide
beurre
margarine
yaourt: yaourt, yogourt, yoghourt, skyr
fromage blanc: fromage blanc, petit suisse, faisselle
fromage frais: fromage frais, fromage a tartiner
mascarpone
ricotta
mozzarella
parmesan: parmesan, parmigiano, grana padano
emmental: emmental, gruyere, fromage rape
comté
cheddar
feta
chèvre: fromage de chevre, chevre
camembert
brie
raclette
roquefort: roquefort, bleu
œuf: oeuf
poulet: poulet, blanc de poulet
dinde
canard
bœuf: boeuf, steak hache, steak
veau
porc: porc, roti de porc, echine
agneau
jambon: jambon, jambon blanc, jambon cru
lardons: lardon, allumettes fumees, bacon, poitrine fumee
saucisse: saucisse, chipolata, merguez, knack
saucisson: saucisson, chorizo, salami
saumon
saumon fumé
truite
thon
sardine
maquereau
cabillaud: cabillaud, colin, lieu noir
crevette
surimi
tofu
pâtes: pates, spaghetti, macaroni, penne, coquillette, tagliatelle, fusilli, farfalle
pâtes fraîches: pates fraiches, ravioli, tortellini
gnocchi
riz
semoule: semoule, couscous
boulgour
quinoa
lentilles: lentille
pois chiches: pois chiche
haricots rouges: haricot rouge
haricots blancs: haricot blanc
haricots verts: haricot vert
petits pois: petit pois, petits pois
maïs: mais, mais doux
farine
levure: levure chimique, levure boulangere, levure
fécule: maizena, fecule
sucre
miel
chocolat
cacao
pâte à tartiner: pate a tartiner, pates a tartiner
confiture
compote
amandes: amande
noix: cerneaux de noix, noix
noisettes: noisette
flocons d'avoine: flocon d'avoine, flocons d'avoine, porridge
céréales: cereales pour petit dejeuner, muesli, granola
pain: pain, pain de mie, baguette
brioche
biscottes: biscotte
biscuits: biscuit, gateau
tortilla: tortilla, wrap
pâte feuilletée: pate feuilletee, pates feuilletees
pâte brisée: pate brisee, pates brisees
pâte à pizza: pate a pizza, pates a pizza
pizza
chapelure
sauce tomate: sauce tomate, sauces tomate, passata, coulis de tomate
concentré de tomate: concentre de tomate
tomates pelées: tomates pelees, pulpe de tomate, tomates concassees
pesto
moutarde
mayonnaise
ketchup
sauce soja
vinaigre
huile d'olive
huile: huile de tournesol, huile de colza, huile
olives: olive
cornichons: cornichon
bouillon
soupe: soupe, veloute, potage
houmous: houmous, hummus
tomate
courgette
aubergine
poivron
carotte
pomme de terre: pomme de terre, pommes de terre
patate douce
oignon
échalote
ail
poireau
champignon
épinards: epinard
brocoli
chou-fleur: chou fleur
chou
salade: salade, laitue, mache, roquette
concombre
avocat
radis
betterave
céleri
fenouil
courge: courge, butternut, potiron, potimarron
endive
navet
gingembre
basilic
persil
coriandre
citron
citron vert
orange
clémentine: clementine, mandarine
pomme
poire
banane
fraise
framboise
myrtille
raisin
pêche
abricot
mangue
ananas
kiwi
jus de fruits: jus de fruit, jus d'orange, jus de pomme
café
thé
sel
poivre
eau
noix de muscade: noix de muscade, muscade
noix de coco
beurre de cacahuète
lait concentré
curry
cannelle
vanille
vin blanc
vin rouge
ail des ours
pain burger: pain burger, pains burger, pain a burger, pains a burger
`.trim().split('\n').map(l => {
  const [nom, mots] = l.split(':');
  return { nom: nom.trim(), mots: (mots || nom).split(',').map(m => m.trim()) };
});
