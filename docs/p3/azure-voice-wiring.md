# Câblage Azure STT/TTS et configuration voix partagée

Date : 2026-12-11
Référence : docs/handoff/HANDOFF_v1.6_DRAFT_2026-12-11.md (alignement sur Z12 Voice v1.4).
Mise à jour 2026-12-11 (PR #4) : la configuration voix suit maintenant exactement le schéma fusionné de Z12 Voice, voir `voice-schema-sync.md`.

Statut : code et tests livrés. Aucun appel Azure réel exécuté. Provider A reste provisoire ; ce câblage ne remplace ni la qualification (panel de 50 enregistrements) ni la preuve TTFA.

## Ce qui est ajouté

| Élément | Fichier | Rôle |
|---|---|---|
| Configuration voix partagée | `src/voice/z12/` + `src/voice/voice-profile.ts` | Schéma et catalogue copiés de Z12 Voice (source de vérité, voir `voice-schema-sync.md`). Règles propres à l'humanoïde : TTS en magasin sur Azure seulement, clonage désactivé par défaut (`ENABLE_VOICE_CLONING`), voix par défaut toujours un `template`. |
| Config Azure | `src/providers/azure/azure-config.ts` | Clé et région lues dans l'environnement seulement (`AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`). Région canadienne obligatoire (`canadacentral`, `canadaeast`). La clé n'est ni sérialisée ni incluse dans les erreurs. |
| Adaptateur TTS | `src/providers/azure/azure-tts-provider.ts` | `TTSProvider` Azure Neural TTS (REST, corps de réponse en flux, PCM 16 kHz mono). Découpage par phrase pour lancer la synthèse avant la fin du texte. Voix clonée : point de terminaison Custom Voice, Canada Central seulement, refus avant tout appel réseau sans consentement. |
| Adaptateur STT | `src/providers/azure/azure-stt-provider.ts` | `STTProvider` Azure (REST audio court, ≤ 60 s, fr-CA / en-CA / ar-MA). Limite : un seul résultat final, pas de résultats partiels ; le vrai streaming (WebSocket) relève de M5 et remplacera cet adaptateur sans toucher au cœur. |
| Contrat de sortie audio | `src/contracts/audio-sink.ts` | Haut-parleur et avatar HeyGen (lip-sync seulement) reçoivent l'audio par le même contrat. L'adaptateur HeyGen relève de P5. |
| Tour vocal | `src/pipeline/voice-turn.ts` | Ordre verrouillé : STT → garde d'entrée P0 → ModelGateway → Output Gate P0 → TTS → haut-parleur + avatar. Aucun moteur parole à parole. |

## Décisions appliquées

- Pas de Gemini Live parole à parole dans le runtime : l'Output Gate doit voir le texte avant toute synthèse. Un test vérifie qu'aucun SDK de ce type n'entre dans `src/`.
- Compromis P0 documenté : l'Output Gate vérifie la réponse complète avant le TTS, ce qui coûte du TTFA. Le filtrage phrase par phrase est une optimisation ultérieure, à mesurer.
- La garde d'entrée P0 actuelle sur `main` est en français seulement : une phrase en darija ou en anglais est bloquée (fail-safe). L'élargissement EN/darija fait dans la copie locale du 2026-10-03 n'est pas encore poussé.

## Vérifié / non vérifié

- Vérifié : `npm test` sous Node 24, avec `fetch` simulé (aucun réseau).
- Non vérifié : appels Azure réels (clé requise), qualité des voix ar-MA en darija (à juger par de vrais locuteurs), latence réelle et TTFA, accès et coût d'Azure Custom Neural Voice, typecheck `tsc` (aucune dépendance installée dans cette session).

## Utilisation

```sh
export AZURE_SPEECH_KEY=...        # jamais dans le code ni dans git
export AZURE_SPEECH_REGION=canadacentral
```

```ts
const config = loadAzureSpeechConfig();
const stt = new AzureSTTProvider({ config });
const tts = new AzureTTSProvider({ config, voices: new VoiceRegistry() });
```
