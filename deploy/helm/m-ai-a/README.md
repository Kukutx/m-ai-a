# Helm chart

How to install it and its settings: [docs/operations.md](../../../docs/operations.md) and [`values.yaml`](values.yaml).

## Releases installed before 1.0.45

Before 1.0.45 the chart was named `embed-assistant`. That name is part of every resource name and of the Deployments' selector, which cannot change. Upgrade such a release with `--set nameOverride=embed-assistant`, and keep the value in its values file: its resources keep their names. Without it, `helm upgrade` stops before changing anything and says so. Tools that render the chart without a cluster (`helm template`, Argo CD) do not stop: add the value before the first sync.
