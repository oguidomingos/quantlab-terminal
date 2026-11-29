"use client";

// Episodes tab: the 41 playlist videos; clicking one scopes Search to that episode.
import { hms } from "../../../lib/lab";
import { ErrorLine, Spinner, ep, useVideos } from "./shared";

export default function EpisodesTab({ active, onPick }: { active: string; onPick: (videoId: string) => void }) {
  const q = useVideos();
  if (q.isLoading) return <div className="p-2"><Spinner label="loading episodes…" /></div>;
  if (q.error) return <ErrorLine error={q.error} />;
  const vids = q.data ?? [];
  if (!vids.length) return <div className="dim p-2">No episodes ingested yet.</div>;
  const total = vids.reduce((s, v) => s + v.duration, 0);

  return (
    <div className="h-full overflow-auto">
      <table className="data-table">
        <thead>
          <tr>
            <th>#</th>
            <th className="!text-left">Title</th>
            <th>Dur</th>
            <th>Frames</th>
          </tr>
        </thead>
        <tbody>
          {vids.map((v) => (
            <tr
              key={v.id}
              onClick={() => onPick(v.id)}
              title="search inside this episode"
              className={v.id === active ? "bg-[#1a1a1a]" : ""}
            >
              <td className={v.id === active ? "amber" : "dim"}>{ep(v.idx).slice(3)}</td>
              <td className="!text-left max-w-0 w-full">
                <div className="truncate" title={v.title}>{v.title}</div>
              </td>
              <td className="tabular-nums">{hms(v.duration)}</td>
              <td className="tabular-nums dim">{v.n_frames}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="dim px-2 py-1 text-[10px]">
        {vids.length} episodes · {hms(total)} total · {vids.reduce((s, v) => s + v.n_frames, 0)} frames
      </div>
    </div>
  );
}
