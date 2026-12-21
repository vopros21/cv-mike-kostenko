// Project filters on the homepage ("Things I've built"). Without JavaScript the buttons stay
// hidden and every card shows. Each card lists its areas in data-tags; a button with
// aria-pressed="true" is the active filter, and the result count is announced (role="status").
// With the Java filter on, the same status line adds "Java is also my day job: see Work."
(function () {
  'use strict';

  var bar = document.getElementById('filters');
  var count = document.getElementById('filter-count');
  var javaNote = document.getElementById('java-note');
  var cards = Array.prototype.slice.call(document.querySelectorAll('#projects > .card'));
  if (!bar || !count || !cards.length) return;
  var buttons = Array.prototype.slice.call(bar.querySelectorAll('button[data-filter]'));

  function apply(filter) {
    var shown = 0;
    cards.forEach(function (card) {
      var tags = (card.getAttribute('data-tags') || '').split(/\s+/);
      var match = filter === 'all' || tags.indexOf(filter) >= 0;
      card.hidden = !match;
      if (match) shown++;
    });
    buttons.forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-filter') === filter ? 'true' : 'false');
    });
    var noun = shown === 1 ? ' project' : ' projects';
    count.textContent = filter === 'all' ? 'All ' + shown + noun
      : shown + noun + ' of ' + cards.length + '.';
    if (javaNote) javaNote.hidden = filter !== 'java';
  }

  buttons.forEach(function (b) {
    b.addEventListener('click', function () { apply(b.getAttribute('data-filter')); });
  });
  apply('all');           // before the bar is shown, so the first count isn't announced
  bar.hidden = false;
})();
