; Własny wygląd i teksty instalatora bluetube music (NSIS)
; Uwaga: każdy !define musi być w jednej fizycznej linii — NSIS nie skleja stringów.

!macro customHeader
  !define MUI_WELCOMEPAGE_TITLE "Instalacja bluetube music"
  !define MUI_WELCOMEPAGE_TEXT "Ta prosta instalacja instaluje bluetube music na Twoim komputerze.$\r$\n$\r$\n"
  !define MUI_FINISHPAGE_TITLE "Instalacja zakończona"
  !define MUI_FINISHPAGE_TEXT "bluetube music zostało zainstalowane na Twoim komputerze.$\r$\n$\r$\n"
!macroend
