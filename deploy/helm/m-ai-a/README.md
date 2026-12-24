# Helm chart

How to install it and its settings: [docs/operations.md](../../../docs/operations.md) and [`values.yaml`](values.yaml).

## Releases installed before 1.0.45

`nameOverride` names every resource and the Deployments' selector, which cannot change: a release keeps in its values file the value it was installed with (a release installed before 1.0.45 set it on its way through 1.0.45 to 1.0.58). An upgrade with another value, or without it, stops before changing anything, and says which value the release has (a `fullnameOverride` added or changed is not stopped: it makes the resources anew under that name). Tools that render the chart without a cluster (`helm template`, Argo CD) do not stop: look at the value before the first sync.

A release still on 1.0.44 or older goes through the chart of 1.0.58 first. And from any version up to 1.0.58, once only pods of that version run and before the next upgrade, move its stored secrets and count them:

```sh
kubectl exec deploy/<name> -- node dist/cli/rotateSecrets.js             # <name>: the release's full name, such as ga-m-ai-a
kubectl exec deploy/<name> -- node dist/cli/rotateSecrets.js --dry-run   # every line: 0 to re-encrypt
```
