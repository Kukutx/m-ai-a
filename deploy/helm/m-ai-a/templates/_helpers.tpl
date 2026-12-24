{{- define "ga.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{- define "ga.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/*
Stops an upgrade that would give this release other resource names or another selector than it was installed with
(another nameOverride, or the chart's own name instead of it): its resources would be created again beside the old
ones, which Helm then deletes. Helm's lookup sees the cluster on install and upgrade only (helm template and a
client-side dry run render as for a new release). The Deployments are listed only when the release's own is not found as
it should be; this chart's is the one whose container "web" has RUN_WORKER.
*/}}
{{- define "ga.keepInstalledName" -}}
{{- if .Release.IsUpgrade -}}
{{- $name := include "ga.name" . -}}
{{- $own := lookup "apps/v1" "Deployment" .Release.Namespace (include "ga.fullname" .) -}}
{{- if ne (dig "spec" "selector" "matchLabels" "app.kubernetes.io/name" "" $own) $name -}}
{{- range (lookup "apps/v1" "Deployment" .Release.Namespace "").items -}}
{{- $labels := dig "spec" "selector" "matchLabels" dict . -}}
{{- $installed := get $labels "app.kubernetes.io/name" -}}
{{- if and (eq (get $labels "app.kubernetes.io/instance") $.Release.Name) (ne $installed $name) -}}
{{- range (dig "spec" "template" "spec" "containers" list .) -}}
{{- if eq .name "web" -}}
{{- range .env -}}
{{- if eq .name "RUN_WORKER" -}}
{{- fail (printf "release %s was installed with the name %s: upgrade it with --set nameOverride=%s and keep that in its values, so that its resources keep their names. Nothing was changed" $.Release.Name $installed $installed) -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{- define "ga.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
app.kubernetes.io/name: {{ include "ga.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "ga.selectorLabels" -}}
app.kubernetes.io/name: {{ include "ga.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "ga.serviceAccountName" -}}
{{- if .Values.serviceAccount.create -}}
{{- default (include "ga.fullname" .) .Values.serviceAccount.name -}}
{{- else -}}
{{- default "default" .Values.serviceAccount.name -}}
{{- end -}}
{{- end -}}

{{- define "ga.secretName" -}}
{{- default (include "ga.fullname" .) .Values.existingSecret -}}
{{- end -}}

{{- define "ga.image" -}}
{{- printf "%s:%s" .Values.image.repository (default .Chart.AppVersion .Values.image.tag) -}}
{{- end -}}

{{/* Pod spec shared by the web and worker Deployments. Call with (dict "root" $ "component" "web"|"worker"). */}}
{{- define "ga.podSpec" -}}
{{- $root := .root -}}
{{- $v := $root.Values -}}
serviceAccountName: {{ include "ga.serviceAccountName" $root }}
{{- with $v.imagePullSecrets }}
imagePullSecrets: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with $v.priorityClassName }}
priorityClassName: {{ . }}
{{- end }}
securityContext: {{- toYaml $v.podSecurityContext | nindent 2 }}
terminationGracePeriodSeconds: {{ $v.terminationGracePeriodSeconds }}
containers:
  - name: {{ .component }}
    image: {{ include "ga.image" $root }}
    imagePullPolicy: {{ $v.image.pullPolicy }}
    securityContext: {{- toYaml $v.securityContext | nindent 6 }}
    ports:
      - name: http
        containerPort: 8787
        protocol: TCP
    env:
      - name: PORT
        value: "8787"
      - name: PUBLIC_BASE_URL
        value: {{ $v.publicBaseUrl | quote }}
      - name: RUN_WORKER
        value: {{ if eq .component "worker" }}"true"{{ else if $v.worker.separate }}"false"{{ else }}"true"{{ end }}
      {{- if $v.models }}
      - name: MODELS_CONFIG
        value: /etc/m-ai-a/models.json
      {{- end }}
      {{- range $k, $val := $v.env }}
      - name: {{ $k }}
        value: {{ $val | quote }}
      {{- end }}
    envFrom:
      - secretRef:
          name: {{ include "ga.secretName" $root }}
      {{- with $v.extraEnvFrom }}
      {{- toYaml . | nindent 6 }}
      {{- end }}
    startupProbe:
      httpGet: { path: /healthz, port: http }
      periodSeconds: 2
      failureThreshold: 60
    livenessProbe:
      httpGet: { path: /healthz, port: http }
      periodSeconds: 15
      timeoutSeconds: 3
    readinessProbe:
      httpGet: { path: /readyz, port: http }
      periodSeconds: 5
      timeoutSeconds: 3
    lifecycle:
      preStop:
        exec:
          command: ["node", "-e", "setTimeout(() => {}, {{ mul $v.preStopSleepSeconds 1000 }})"]
    resources: {{- toYaml (ternary $v.worker.resources $v.resources (and (eq .component "worker") (not (empty $v.worker.resources)))) | nindent 6 }}
    volumeMounts:
      - name: tmp
        mountPath: /tmp
      {{- if $v.models }}
      - name: models
        mountPath: /etc/m-ai-a
        readOnly: true
      {{- end }}
      {{- with $v.extraVolumeMounts }}
      {{- toYaml . | nindent 6 }}
      {{- end }}
volumes:
  - name: tmp
    emptyDir: {}
  {{- if $v.models }}
  - name: models
    configMap:
      name: {{ include "ga.fullname" $root }}-models
  {{- end }}
  {{- with $v.extraVolumes }}
  {{- toYaml . | nindent 2 }}
  {{- end }}
{{- with $v.nodeSelector }}
nodeSelector: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with $v.affinity }}
affinity: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with $v.tolerations }}
tolerations: {{- toYaml . | nindent 2 }}
{{- end }}
{{- with $v.topologySpreadConstraints }}
topologySpreadConstraints: {{- toYaml . | nindent 2 }}
{{- end }}
{{- end -}}
