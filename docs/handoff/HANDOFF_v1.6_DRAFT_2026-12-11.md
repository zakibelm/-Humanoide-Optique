# Humanoïde Optique — Handoff Global v1.6 (BROUILLON)

Version : 1.6 — BROUILLON, à valider par Zaki. Tant qu'elle n'est pas validée, la v1.5 LOCKED reste canonique.
Date : 2026-12-11
Portée : seule la partie « Voix / Z12 Voice » change. Tout le reste reste tel quel : Brain (LLM + Skill + RAG), ModelGateway / OpenRouter, HeyGen = avatar et lip-sync seulement, Policy Engine hors LLM (Tool Gate, Output Gate), Risk Preflight, TTFA ≤ 1,5 s à prouver, Loi 25 / CASL, roadmap P-1 à P8, Jev hors P0, marchés Québec + Maroc, données au Canada avec rétention zéro.

Note de source : brouillon rédigé à partir de la v1.2 du projet claude.ai et de l'audit d'alignement du 2026-10-03. Le texte complet de la v1.5 LOCKED est dans ce dépôt (docs/handoff/HANDOFF_v1.5_LOCKED.md) et reste la référence pour tout ce qui n'est pas listé ici.

Mise en œuvre : le câblage Azure STT/TTS, la configuration voix partagée et la chaîne de tour vocal décrits ici sont implémentés dans ce dépôt (voir docs/p3/azure-voice-wiring.md). Cela ne vaut pas validation de Provider A ni preuve P0 : aucun appel Azure réel n'a été exécuté.

## 0. Changelog v1.5 → v1.6

La v1.4 (brouillon) de Z12 Voice, du 2026-12-11, change de cap : SaaS multi-clients, Gemini Live en parole à parole, ligne VoIP, voix neuronales Azure pour les dialectes arabes, voix modèles par défaut et clonage réel en option premium. La v1.6 dit ce que l'Humanoïde reprend de ce virage, et ce qu'il refuse.

## 1. Décision maintenue : Z12 Voice reste hors runtime

- Décision v1.1 n° 2 « Z12 Voice = hors runtime » : maintenue.
- L'Humanoïde reste en magasin, sans téléphonie. Toute la partie ligne VoIP, LiveKit, transfert d'appel et numéro par client de Z12 Voice v1.4 ne s'applique pas.
- Ce que l'Humanoïde partage avec Z12 Voice : la couche de paramétrage (persona, voix, langue, dialecte) et le catalogue de voix. Sens de dépendance confirmé par l'audit du 2026-10-03 : le studio vocal s'aligne sur les contrats de l'Humanoïde, pas l'inverse.

## 2. Gemini Live : refusé comme cerveau vocal de l'Humanoïde

Constat : en parole à parole, le modèle produit lui-même l'audio. La réponse n'existe jamais sous forme d'enveloppe structurée avant d'être entendue. L'Output Gate (v1.2, §20.2), qui doit décider ALLOW / HUMAN_REVIEW / BLOCK avant le TTS et l'avatar, ne peut donc pas s'appliquer.

Conflits avec les décisions verrouillées :
- RED bloqué techniquement hors LLM (Policy Engine) : contourné.
- TTS sous notre contrôle (décision 15) : perdu.
- SDK fournisseur hors du cœur (décision 8) et architecture autour de nos contrats : un seul fournisseur fait l'oreille, le cerveau et la bouche.
- Données au Canada avec rétention zéro : NON VÉRIFIÉ pour l'API Gemini Live ; à considérer comme non conforme tant qu'aucune preuve écrite n'existe.

Décision proposée :
- La chaîne de l'Humanoïde reste STT → ModelGateway (LLM) → Policy Engine / Output Gate → TTS → HeyGen.
- Gemini Live peut entrer au banc d'essai seulement en mode « audio entrant, texte sortant », derrière STTProvider / ModelGateway, pour que la réponse passe par l'Output Gate. Disponibilité de ce mode et latence : NON VÉRIFIÉES.
- Un mode parole à parole n'est admissible que pour des échanges GREEN sans données personnelles (ex. accueil), et seulement si un test prouve qu'une coupure en sortie est possible. À ne pas planifier avant P5bis.

## 3. Voix : ce que l'Humanoïde reprend de Z12 Voice v1.4

### 3.1 Voix neuronales Azure pour l'arabe dialectal
- Confirme la recommandation provisoire du Provider A (Azure Neural TTS).
- Locales ciblées : ar-MA (darija) pour le Maroc ; ar-SA et ar-AE possibles plus tard. Catalogue exact à reconfirmer sur la page officielle Azure.
- Région : Azure Canada Central, déjà retenue pour les essais (audit A3).
- Test obligatoire avec de vrais locuteurs de chaque dialecte avant toute vente (même règle que Z12 Voice v1.4 §2.3).

### 3.2 Voix modèles par défaut, clonage réel en option
- Par défaut : voix modèles neuronales (catalogue), choisies par persona et par LocalePack.
- Option premium : voix clonée d'un employé du magasin via Azure Custom Neural Voice.
  - Consentement enregistré de la personne clonée, conservé comme preuve (exigence Microsoft et Loi 25 : la voix est une donnée biométrique).
  - Accès Custom Neural Voice sur demande auprès de Microsoft : NON VÉRIFIÉ pour le compte de Zaki. Coût : NON VÉRIFIÉ.
  - L'assistant garde son propre nom ; il ne se présente jamais comme l'employé.
  - Le magasin peut changer de voix à tout moment (simple changement de tts_profile).
- Ce point comble une partie de l'élément ouvert « politique détaillée de consentement » (v1.2 §34) pour le volet clonage vocal.

### 3.3 Correction factuelle sur le dépôt Z12-Voice-v1
- Vérifié le 2026-12-11 : les « voix clonées » du dépôt ne sont pas de vrais clones. Ce sont des profils écrits à la main (src/data/voices.ts) ; le parcours de clonage demande seulement une description JSON à Gemini, et la lecture utilise les voix Gemini Kore / Charon avec un réglage de hauteur.
- Cohérent avec l'audit du 2026-10-03 (P1, corrigé : libellé « profil vocal simulé »).
- Conséquence : on reprend du dépôt les structures (VoicePersona, DialectOption, AudioSettings, profils de tonalité), jamais ses voix comme référence de qualité. Le lot d'écoute des 6 voix (verdict de Zaki : acceptable, style perçu commercial) jugeait des voix Gemini paramétrées, pas des clones.

### 3.4 Profil par client
- L'idée « un assistant par client avec son profil, sa RAG et ses sessions » de Z12 Voice correspond déjà à l'AgentConfig de l'Humanoïde (un agent par magasin : Skill, RAG, Persona, LocalePack, tts_profile).
- Proposition : un schéma de configuration persona / locale / voix partagé entre les deux produits (audit P2), pour qu'une voix réglée dans le studio soit utilisable telle quelle par l'Humanoïde.

## 4. Benchmark voix (mise à jour)

Branches à comparer sur les phrases du contexte optique (fr-CA, darija, mélange FR/AR, bruit de magasin) :
- A : Azure STT + Azure Neural TTS (référence provisoire, région Canada).
- B : Deepgram Nova-3 STT + Azure Neural TTS (recommandation coût du Provider A).
- C : Azure STT + Chatterbox (déjà proposée, voix sur notre infrastructure).
- D (nouveau, optionnel) : Gemini Live audio entrant / texte sortant + Azure Neural TTS. Rejetée d'office si le mode texte sortant n'existe pas ou si la résidence des données ne peut pas être prouvée.

Mesures : TTFA P50/P95 avec HeyGen branché, WER par locale (graphies multiples pour la darija), coût par minute en CAD, stabilité.

## 5. Décisions verrouillées : ajustements proposés

- n° 2 « Z12 Voice = hors runtime » : maintenue et précisée (partage du paramétrage et du catalogue de voix seulement).
- Nouvelle : aucun moteur parole à parole ne remplace la chaîne STT → LLM → Output Gate → TTS dans l'Humanoïde.
- Nouvelle : voix modèles par défaut ; clonage réel seulement avec consentement enregistré, via un fournisseur benchmarké.

## 6. Ce qui reste non vérifié

- Qualité des voix Azure en darija avec de vrais locuteurs.
- Mode texte sortant et latence de Gemini Live.
- Résidence des données et rétention de l'API Gemini Live.
- Accès et coût d'Azure Custom Neural Voice.
- Latence combinée TTS + lip-sync HeyGen (P5bis).

## 7. Prochaine action unique

Inchangée : fermer P0 (TTFA mesuré, 50 enregistrements de qualification STT), puis lancer le banc d'essai voix A/B/C, la branche D seulement si son mode texte sortant est confirmé.
