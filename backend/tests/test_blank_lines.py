from app.services import richtext


def test_blank_lines_survive_cleaning_and_the_plain_text():
    clean = richtext.sanitize("<p>one</p><p></p><p>two<br><br>three</p>")
    assert clean == "<p>one</p><p></p><p>two<br><br>three</p>"
    assert richtext.read(clean)[0] == "one\n\ntwo\n\nthree"


def test_blocks_still_read_as_single_lines():
    assert richtext.read("<ul><li><p>a</p></li><li><p>b</p></li></ul><p>c<br></p>")[0] == "a\nb\nc"
    assert richtext.read("<p></p><p></p>")[0] == ""
