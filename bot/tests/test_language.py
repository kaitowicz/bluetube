from bluety.language import detect_language


def test_detects_polish_by_diacritics():
    assert detect_language("Czy można pobrać utwór do MP3?") == "pl"
    assert detect_language("Gdzie jest ustawienie motywu?") == "pl"


def test_detects_polish_without_diacritics():
    assert detect_language("jak zainstalowac nowa wersje na windows") == "pl"
    assert detect_language("czy bot dziala") == "pl"


def test_detects_english():
    assert detect_language("How do I download a song to MP3?") == "en"
    assert detect_language("Does the app work on Windows?") == "en"


def test_empty_and_unknown_fall_back_to_polish():
    assert detect_language("") == "pl"
    assert detect_language("bluetube") == "pl"
