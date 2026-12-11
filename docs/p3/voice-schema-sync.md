# Schéma voix partagé avec Z12 Voice

Date : 2026-12-11

## Source de vérité

**Z12 Voice est la source de vérité du schéma voix.** Les fichiers suivants sont des copies octet pour octet de `zakibelm/Z12-Voice-v1`, commit `bed1087` (PR #2 « Voice profiles v1.4 ») :

| Copie dans ce dépôt | Origine dans Z12 Voice | SHA-256 |
|---|---|---|
| `src/voice/z12/profile.ts` | `src/voice/profile.ts` | `a0b565fa18b34ef61fa769d5a13a7f9a96293f69174897140d8dc4d57575c536` |
| `src/voice/z12/catalog.ts` | `src/voice/catalog.ts` | `0d8ef1b44beb2dbea2297c1552ded26512ee0ad1c6637bceb1ff9713e4b71539` |

Un test (`tests/voice-profile.test.ts`) échoue si une copie est modifiée ici. Pour changer le schéma : modifier Z12 Voice d'abord, puis recopier les deux fichiers et mettre à jour les empreintes dans le test et dans ce tableau.

Seul le côté serveur est repris. L'interface de Z12 Voice est un prototype ; l'humanoïde aura sa propre interface.

## Ce qui est partagé, tel quel

- Champs du profil : `id`, `assistantName`, `locale`, `provider` (`azure` | `gemini`), `providerVoiceId`, `prosody` (`rate`, `pitch`), `kind`.
- Sortes de profil : `template` (défaut), `simulated` (voix modèle réglée, pas un clone), `cloned` (Azure Custom Neural Voice, avec `deploymentId` et `consent`).
- Consentement : `subjectName`, `recordedAt`, `evidenceRef`, `collectedBy`, `scope: "voice-clone"`, `revokedAt`. L'assistant garde son nom (`assistantName` différent de `subjectName`).
- Interrupteur : `ENABLE_VOICE_CLONING`, désactivé par défaut.
- Catalogue Azure : voix féminine et masculine pour ar-MA, ar-SA, ar-AE, fr-CA, en-US. `verified: false` partout tant qu'une vraie clé n'a pas confirmé les noms.
- Identifiant de voix : un profil modèle a pour `id` l'identifiant du catalogue (ex. `azure:fr-CA-SylvieNeural`).

## Règles propres à l'humanoïde (en plus du schéma)

- TTS en magasin sur Azure seulement : un profil `provider: "gemini"` est refusé. Gemini reste possible comme modèle de langage via le ModelGateway, jamais comme voix ni en parole à parole.
- Région Azure canadienne obligatoire (`canadacentral` ou `canadaeast`) ; Z12 Voice accepte n'importe quelle région avec `canadacentral` par défaut. Voix clonée : `canadacentral` seulement.
- Sortie audio en flux PCM 16 kHz mono, par phrase, pour le haut-parleur et l'avatar ; Z12 Voice renvoie un WAV 24 kHz complet. C'est un détail d'adaptateur, pas du schéma.
- Chaîne inchangée : STT → garde d'entrée → ModelGateway → Output Gate → TTS → haut-parleur et avatar.

## Non vérifié

Noms de voix contre une vraie ressource Azure, qualité des dialectes avec de vrais locuteurs, accès et coût d'Azure Custom Neural Voice.
