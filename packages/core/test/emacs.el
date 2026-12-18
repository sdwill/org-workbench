;; Answers the cases written by generate.mjs using real org-mode, with Scott's settings.
;; faketime -f '2026-12-18 10:37:00' emacs --batch -l emacs.el IN.json OUT.json
(require 'json) (require 'org) (require 'org-clock) (require 'org-element)
(setq org-log-into-drawer t org-duration-format 'h:mm
      org-log-note-headings '((done . "%t Closing note") (state . "%t State %s from %S") (note . "%t") (refile . "%t Refiled") (clock-out . ""))
      org-todo-keywords '((sequence "TODO(t)" "AWAIT(a)" "BLOCKED(b)" "IDEA(i)" "|" "DONE(d)" "CANCELED(c)")
                          (sequence "MEETING(m)" "EVENT(v)" "|" "ENDED(e)" "CANCELED(c)" "SKIPPED(s)")
                          (sequence "[ ](T)" "[-](S)" "[?](W)" "|" "[x](D)"))
      ;; Doom's defaults
      org-clock-in-resume t org-clock-out-remove-zero-time-clocks t org-enforce-todo-dependencies t org-tags-column 0
      org-clock-persist nil make-backup-files nil auto-save-default nil create-lockfiles nil
      org-clock-auto-clock-resolution nil org-element-use-cache nil org-log-done nil)
(add-hook 'org-blocker-hook #'org-block-todo-from-children-or-siblings-or-parent)
(defun at-line (n) (goto-char (point-min)) (forward-line n))
(defun flush-note () (when (memq 'org-add-log-note post-command-hook) (save-window-excursion (org-add-log-note))))
(defun answer (c)
  (let* ((op (alist-get 'op c)) (text (alist-get 'text c)) (line (alist-get 'line c)) (extra nil))
    (if (equal op "read-date")
        (let* ((cur (alist-get 'current c)) (def (and (> (length cur) 0) (org-time-string-to-time cur)))
               org-time-was-given org-end-time-was-given
               (ans (org-read-date-analyze (alist-get 'input c) (or def (current-time)) (decode-time (or def (current-time))))))
          (concat (format-time-string (if org-time-was-given "%Y-%m-%d %H:%M" "%Y-%m-%d") (org-encode-time ans)) (if org-end-time-was-given (concat "-" org-end-time-was-given) "")))
      (with-temp-buffer
        (insert text) (org-mode) (setq org-log-done (and (eq (alist-get 'logdone c) t) 'time))
        (setq org-clock-marker (make-marker) org-clock-hd-marker (make-marker))
        (at-line line)
        (condition-case err
            (pcase op
              ("clock-in" (org-clock-in) (setq org-clock-marker (make-marker)))
              ((or "clock-out" "clock-cancel")
               (end-of-line) (move-marker org-clock-marker (point)) (save-excursion (org-back-to-heading t) (move-marker org-clock-hd-marker (point)))
               (save-excursion (beginning-of-line) (re-search-forward "\\[[^]]*\\]") (setq org-clock-start-time (org-time-string-to-time (match-string 0))))
               (if (equal op "clock-out") (org-clock-out) (beginning-of-line) (end-of-line) (org-clock-cancel)))
              ("todo" (let ((to (alist-get 'to c))) (cl-letf (((symbol-function 'y-or-n-p) (lambda (&rest _) t))) (org-todo (if (equal to "") 'none to)) (flush-note))))
              ((or "schedule" "deadline")
               (let ((w (alist-get 'when c)))
                 (funcall (if (equal op "schedule") #'org-schedule #'org-deadline) (if (equal w "") '(4) nil) (if (equal w "") nil w))))
              ("table"
               (if (equal (alist-get 'place c) "end")
                   (progn (goto-char (point-max)) (unless (bolp) (insert "\n")))
                 (at-line (/ (count-lines (point-min) (point-max)) 2)) (if (re-search-forward "^\\*+ " nil t) (beginning-of-line) (goto-char (point-max)) (unless (bolp) (insert "\n"))))
               (insert "#+BEGIN: clocktable " (alist-get 'params c) "\n#+END:\n") (forward-line -2) (org-ctrl-c-ctrl-c))
              ("promote" (org-promote-subtree)) ("demote" (org-demote-subtree))
              ("move-up" (org-move-subtree-up)) ("move-down" (org-move-subtree-down))
              ("nudge" (forward-char (alist-get 'ch c)) (if (eq (alist-get 'up c) t) (org-timestamp-up) (org-timestamp-down)))
              ("checkbox" (org-toggle-checkbox)))
          (error (setq extra (error-message-string err))))
        (if extra (concat "ERROR " extra) (buffer-substring-no-properties (point-min) (point-max)))))))
(let* ((in (nth 0 command-line-args-left)) (out (nth 1 command-line-args-left))
       (cases (let ((json-array-type 'list) (json-object-type 'alist) (json-false :false)) (json-read-file in)))
       (coding-system-for-write 'utf-8) (inhibit-message t) res)
  (setq command-line-args-left nil)
  (dolist (c cases) (push (answer c) res))
  (with-temp-file out (insert (json-encode `((now . ,(format-time-string "%Y-%m-%d %H:%M")) (org . ,(org-version)) (answers . ,(vconcat (nreverse res))))))))
