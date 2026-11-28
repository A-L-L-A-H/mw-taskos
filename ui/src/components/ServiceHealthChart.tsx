import { LineChart } from "@moonwitness/ui/components/chart";
import { EmptyState } from "@moonwitness/ui/components/empty-state";
import { Panel } from "@moonwitness/ui/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@moonwitness/ui/components/table";
import type { DiscoveredService, ServiceSample } from "../types";
import "./../styles/radar.css";

interface Props {
  readonly services: readonly DiscoveredService[];
  readonly samples: readonly ServiceSample[];
}

function sampleLabels(samples: readonly ServiceSample[]): readonly string[] {
  return samples.map((sample) => sample.timestamp.slice(11, 19) + "Z");
}

function latencies(samples: readonly ServiceSample[]): readonly number[] {
  return samples.map((sample) => sample.latencyMs);
}

export function ServiceHealthChart({ services, samples }: Props) {
  const servicesWithSamples = services
    .map((service) => ({
      service,
      points: samples
        .filter((sample) => sample.serviceId === service.id)
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    }))
    .filter((entry) => entry.points.length > 0);

  const allPoints = [...samples].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const axisLabels = sampleLabels(allPoints);

  if (allPoints.length === 0) {
    return (
      <Panel
        title="Service health history"
        description="Samples begin when the local daemon process starts. No persistent history is stored."
        surface="default"
        frame="line"
      >
        <EmptyState
          title="No service samples recorded"
          description="The daemon has not collected a health sample since it started."
          headingLevel={3}
        />
      </Panel>
    );
  }

  return (
    <Panel
      title={`Service health history (${allPoints.length} samples)`}
      description="Samples from the current daemon process only. Restarting the daemon starts a new ring buffer."
      surface="default"
      frame="line"
    >
      <div className="obs-service-health-chart">
        <LineChart
          title="Loopback service latency"
          labels={axisLabels}
          valueLabel="ms"
          renderValue={(value) => `${value} ms`}
          emptyMessage="No service samples recorded."
          series={[
            {
              label: "Latency (ms)",
              values: latencies(allPoints),
            },
          ]}
        />

        <details className="obs-service-health-fallback">
          <summary>Text alternative: sample values</summary>
          <Table scrollLabel="Service health sample values" density="compact">
            <TableHead>
              <TableRow>
                <TableHeader>Time</TableHeader>
                <TableHeader>Service</TableHeader>
                <TableHeader>Online</TableHeader>
                <TableHeader>Latency</TableHeader>
              </TableRow>
            </TableHead>
            <TableBody>
              {allPoints.map((sample) => (
                <TableRow key={`${sample.serviceId}:${sample.timestamp}`}>
                  <TableCell className="obs-mono">{sample.timestamp.slice(11, 19)}Z</TableCell>
                  <TableCell className="obs-mono">{sample.serviceId}</TableCell>
                  <TableCell>{sample.online ? "yes" : "no"}</TableCell>
                  <TableCell className="obs-mono">{sample.latencyMs} ms</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </details>

        <div className="obs-service-health-services">
          {servicesWithSamples.length === 0 ? (
            <p className="obs-card-meta">No service has an individual sample series yet.</p>
          ) : (
            servicesWithSamples.map(({ service, points }) => (
              <div key={service.id} className="obs-card-meta">
                <strong>{service.name}</strong>: {points.length} sample(s), latest {points[points.length - 1]?.latencyMs ?? 0} ms
              </div>
            ))
          )}
        </div>
      </div>
    </Panel>
  );
}
