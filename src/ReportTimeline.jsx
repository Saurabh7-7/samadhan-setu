import React from 'react';
import { createRoot } from 'react-dom/client';

const labels = {
  submitted: 'Report submitted',
  reviewing: 'Under review',
  approved: 'Approved',
  matched: 'Matched with a team',
  in_progress: 'Work in progress',
  completed: 'Completed',
  rejected: 'Not approved',
};

function ReportTimeline({ events = [] }) {
  return (
    <section className="react-report-timeline" aria-label="Report update history">
      <h3>Updates</h3>
      <ol>
        {events.map((event, index) => (
          <li className={index === events.length - 1 ? 'latest' : ''} key={`${event.changed_at}-${index}`}>
            <span className="timeline-dot" aria-hidden="true" />
            <div>
              <strong>{labels[event.status] || event.status}</strong>
              <small>{new Date(event.changed_at).toLocaleString()}</small>
              {event.note && <p>{event.note}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

window.mountReportTimeline = (node, events) => {
  if (!node || node.dataset.reactMounted) return;
  node.dataset.reactMounted = 'true';
  createRoot(node).render(<ReportTimeline events={events} />);
};
