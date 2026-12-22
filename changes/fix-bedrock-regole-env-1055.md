### Changed

- **AWS Bedrock's address rules hold for the models the operator configures too.** A model in the models file (`MODELS_CONFIG`: a deployment, `embeddings` or `rerank`) or set by environment variables that breaks the rules of a connection in the console stops start-up, with the deployment's id and the reason (`bedrock_address_required`, `bedrock_address_https`, `bedrock_address_path`) and never the key: a Bedrock API key (`ABSK…`, `bedrock-api-key-…`) in `ANTHROPIC_API_KEY` (which has no address), or in `OPENAI_API_KEY`, `EMBEDDINGS_API_KEY`, `RERANK_API_KEY` or a models-file deployment with an address other than AWS Bedrock's own, or on another provider's API (Gemini); a Bedrock model id without Bedrock's address; Bedrock's address over `http://` or without `/anthropic`. Before, such a model started and the key went where it was configured. The environment variables have no address for Claude: AWS Bedrock is connected in the console or in a models file.

## Per i clienti

### Modifiche

- **Chiave di AWS Bedrock solo verso AWS Bedrock, anche nella configurazione del server.** Se nella configurazione del server una chiave di AWS Bedrock è indicata per un altro servizio o per un indirizzo diverso da quello di AWS Bedrock, il server non si avvia e dice quale modello correggere, senza mostrare la chiave.
