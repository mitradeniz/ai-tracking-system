package server

import (
	"os"
	"sort"
)

// How much the hub keeps. What it has is a copy: the computers have the events and write the documents
// anew. So when there is too much the oldest makes room and work goes on; only the last revision of each
// document stays, and a request is refused (507) when nothing older is left to drop.

type quota struct {
	devices    int // in the list, but for those that wait for approval
	projects   int // in all
	projectsOf int // made by one device
	events     int // of a project
	allEvents  int
	eventBytes int64 // of a project
	docs       int   // of a project
	docBytes   int64 // of a project, but for the revision that is being written
	bytes      int64 // events and documents of all projects

	// Files that wait to be taken. Nothing makes room for them but their day: one that is new is refused.
	files       int
	filesOf     int // of one device
	fileBytes   int64
	fileBytesOf int64
}

// An event takes about 150 bytes of memory, a revision less: 60 MB in all at most.
var defaultQuota = quota{
	devices:  500,
	projects: 200, projectsOf: 100,
	events: 50_000, allEvents: 400_000, eventBytes: 64 << 20,
	docs: 16, docBytes: 32 << 20,
	bytes: 1 << 30,
	// A device's share holds the largest message, six images of 8 MB; four devices fill all.
	files: 200, filesOf: 50, fileBytes: 256 << 20, fileBytesOf: 64 << 20,
}

func (s *Store) docsSize(id string) (n int64) {
	for _, l := range s.docs[id] {
		n += l.file.end
	}
	return n
}

// roomForEvents drops what is oldest until so many events, of this size together, fit. The caller holds the lock.
func (s *Store) roomForEvents(id string, n int64, count int) error {
	l := s.events[id]
	if l.file.end+n > s.max.eventBytes || len(l.recs)+count > s.max.events {
		// A quarter at once: the file is not written anew for each request.
		if err := s.dropEvents(id, min(s.max.eventBytes*3/4, s.max.eventBytes-n), min(s.max.events*3/4, s.max.events-count)); err != nil {
			return err
		}
	}
	return s.roomInAll(n, count)
}

// roomForDoc drops older revisions until a new one of this size fits. The caller holds the lock.
func (s *Store) roomForDoc(id, name string, n int64) error {
	if _, ok := s.docs[id][name]; !ok && len(s.docs[id]) >= s.max.docs {
		if dropped, err := s.dropDeadDoc(id, name); err != nil {
			return err
		} else if !dropped {
			return ErrFull
		}
	}
	for s.docsSize(id)+n > s.max.docBytes {
		dropped, err := s.dropRevisions(id, name)
		if err != nil {
			return err
		}
		if dropped {
			continue
		}
		// Only last revisions are left. The one of this document is about to be an older one.
		var before int64
		if l, ok := s.docs[id][name]; ok {
			before = l.file.end
		}
		if s.docsSize(id)-before+n > s.max.docBytes {
			return ErrFull
		}
		break
	}
	return s.roomInAll(n, 0)
}

// roomInAll makes room among all projects, in the one that takes the most first.
func (s *Store) roomInAll(n int64, events int) error {
	for {
		size, count := map[string]int64{}, 0
		var all int64
		for id, l := range s.events {
			size[id] = l.file.end + s.docsSize(id)
			all += size[id]
			count += len(l.recs)
		}
		tooLarge, tooMany := all+n > s.max.bytes, events > 0 && count+events > s.max.allEvents
		if !tooLarge && !tooMany {
			return nil
		}
		ids := make([]string, 0, len(size))
		for id := range size {
			ids = append(ids, id)
		}
		sort.Slice(ids, func(i, j int) bool {
			if a, b := len(s.events[ids[i]].recs), len(s.events[ids[j]].recs); !tooLarge && a != b {
				return a > b
			}
			if a, b := size[ids[i]], size[ids[j]]; a != b {
				return a > b
			}
			return ids[i] < ids[j]
		})
		dropped := false
		for _, id := range ids {
			var err error
			if dropped, err = s.shrink(id, tooLarge); err != nil {
				return err
			}
			if dropped {
				break
			}
		}
		if !dropped {
			return ErrFull
		}
	}
}

// shrink drops the older half of what a project has the most of. False: there is nothing older.
func (s *Store) shrink(id string, docsToo bool) (bool, error) {
	l := s.events[id]
	if docsToo && s.docsSize(id) > l.file.end {
		if dropped, err := s.dropRevisions(id, ""); dropped || err != nil {
			return dropped, err
		}
	}
	if len(l.recs) > 1 {
		return true, s.dropEvents(id, l.file.end/2, len(l.recs)/2)
	}
	if docsToo {
		return s.dropRevisions(id, "")
	}
	return false, nil
}

// dropEvents drops events until this much is left. Of the devices that wrote them the one with the most
// goes first, so that none pushes out what the others wrote. The newest stays: the numbers go on from it.
func (s *Store) dropEvents(id string, bytes int64, count int) error {
	l := s.events[id]
	type part struct {
		at    []int // its events, oldest first
		bytes int64
	}
	of := map[string]*part{}
	size, left := l.file.end, len(l.recs)
	for i, r := range l.recs {
		p := of[r.origin]
		if p == nil {
			p = &part{}
			of[r.origin] = p
		}
		p.bytes += r.n + 1
		if i < len(l.recs)-1 {
			p.at = append(p.at, i)
		}
	}
	gone := make([]bool, len(l.recs))
	for size > bytes || left > count {
		var most *part
		for _, p := range of {
			if len(p.at) == 0 {
				continue
			}
			if most == nil || (size > bytes && p.bytes > most.bytes) || (size <= bytes && len(p.at) > len(most.at)) {
				most = p
			}
		}
		if most == nil {
			break
		}
		i := most.at[0]
		most.at = most.at[1:]
		gone[i] = true
		n := l.recs[i].n + 1
		most.bytes -= n
		size -= n
		left--
	}
	kept, lines := make([]eventAt, 0, left), make([]span, 0, left)
	for i, r := range l.recs {
		if !gone[i] {
			kept, lines = append(kept, r), append(lines, r.span)
		}
	}
	f, at, err := l.file.keep(s.eventsPath(id), lines)
	if err != nil {
		return err
	}
	has := make(map[oidKey]struct{}, len(kept))
	for i := range kept {
		kept[i].span = at[i]
		has[kept[i].oid] = struct{}{}
	}
	l.file, l.recs, l.has = f, kept, has
	return nil
}

// dropRevisions drops the older half of the revisions of the project's largest document that has older
// ones, or else a document of a device that is not in any more. False: neither is there.
func (s *Store) dropRevisions(id, but string) (bool, error) {
	most := ""
	for name, l := range s.docs[id] {
		if len(l.revs) > 1 && (most == "" || l.file.end > s.docs[id][most].file.end) {
			most = name
		}
	}
	if most == "" {
		return s.dropDeadDoc(id, but)
	}
	l := s.docs[id][most]
	return true, s.compact(id, most, l, len(l.revs)/2)
}

// dropDeadDoc removes a document whose last revision is from a device that was taken out: nobody takes
// it from there any more. Not "but", the one that is being written.
func (s *Store) dropDeadDoc(id, but string) (bool, error) {
	for name, l := range s.docs[id] {
		if name == but || s.active(l.revs[len(l.revs)-1].by) {
			continue
		}
		if err := os.Remove(s.docPath(id, name)); err != nil {
			return false, err
		}
		l.file.close()
		delete(s.docs[id], name)
		return true, nil
	}
	return false, nil
}
