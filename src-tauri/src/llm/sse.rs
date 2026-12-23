//! Linear incremental SSE framing. Only decode UTF-8 once a complete line is available.
const LIMIT: usize = 1024 * 1024;
#[derive(Default)]
pub(super) struct Decoder {
    line: Vec<u8>,
    data: String,
    after_cr: bool,
    event_bytes: usize,
}
impl Decoder {
    // Return true as soon as the consumer sees a terminal event.
    pub fn push(
        &mut self,
        bytes: &[u8],
        mut consume: impl FnMut(&str) -> Result<bool, String>,
    ) -> Result<bool, String> {
        for &byte in bytes {
            if std::mem::take(&mut self.after_cr) && byte == b'\n' {
                continue;
            }
            if matches!(byte, b'\r' | b'\n') {
                self.after_cr = byte == b'\r';
                if self.line.is_empty() {
                    if self.dispatch(&mut consume)? {
                        return Ok(true);
                    }
                } else {
                    self.field()?;
                }
            } else {
                self.event_bytes += 1;
                if self.event_bytes > LIMIT {
                    return Err("stream_event_too_large".into());
                }
                self.line.push(byte);
            }
        }
        Ok(false)
    }
    fn field(&mut self) -> Result<(), String> {
        let line = std::str::from_utf8(&self.line).map_err(|_| "invalid_stream")?;
        let (field, value) = line
            .trim_start_matches('\u{feff}')
            .split_once(':')
            .unwrap_or((line, ""));
        if field == "data" {
            self.data.push_str(value.strip_prefix(' ').unwrap_or(value));
            self.data.push('\n');
        }
        self.line.clear();
        Ok(())
    }
    fn dispatch(
        &mut self,
        mut consume: impl FnMut(&str) -> Result<bool, String>,
    ) -> Result<bool, String> {
        self.event_bytes = 0;
        if self.data.is_empty() {
            return Ok(false);
        }
        self.data.pop();
        let end = consume(&self.data)?;
        self.data.clear();
        Ok(end)
    }
    pub fn finish(
        &mut self,
        consume: impl FnMut(&str) -> Result<bool, String>,
    ) -> Result<(), String> {
        if !self.line.is_empty() {
            self.field()?;
        }
        self.dispatch(consume)?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn every_byte_split() {
        let input = ": hello\r\ndata: 笔记\r\ndata: 😀\r\n\r\ndata: next\n\ndata: end".as_bytes();
        for i in 0..=input.len() {
            let mut decoder = Decoder::default();
            let mut got = vec![];
            let mut collect = |s: &str| {
                got.push(s.to_owned());
                Ok(false)
            };
            decoder.push(&input[..i], &mut collect).unwrap();
            decoder.push(&input[i..], &mut collect).unwrap();
            decoder.finish(collect).unwrap();
            assert_eq!(got, ["笔记\n😀", "next", "end"]);
        }
    }
    #[test]
    fn limits_are_per_event_and_ignore_trailing_bytes_after_done() {
        let mut d = Decoder::default();
        assert!(d.push(&vec![b'a'; LIMIT], |_| Ok(false)).is_ok());
        assert_eq!(
            d.push(b"x", |_| Ok(false)).unwrap_err(),
            "stream_event_too_large"
        );
        let mut d = Decoder::default();
        assert!(d
            .push(b"data: [DONE]\n\n\xff\n", |s| Ok(s == "[DONE]"))
            .unwrap());
        assert_eq!(
            d.push(b"data: \xff\n", |_| Ok(false)).unwrap_err(),
            "invalid_stream"
        );
    }
}
