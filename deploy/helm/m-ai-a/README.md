# Helm chart

How to install it and its settings: [docs/operations.md](../../../docs/operations.md) and [`values.yaml`](values.yaml).

## Releases installed before 1.0.45

`nameOverride` names every resource and the Deployments' selector, which cannot change: a release keeps in its values file the value it was installed with (a release installed before 1.0.45 set it on its way through 1.0.45 to 1.0.58, whose chart stops an upgrade without it). A release still on 1.0.44 or older goes through the chart of 1.0.58 first.
