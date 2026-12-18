// A picture with a paragraph to itself in a local reply. The kit still
// handles pictures among words and pictures wrapped in a link.
use crate::style::{self, px};
use gpui_kit::base::text::{MarkdownNode, MarkdownParseContext, MarkdownPlugin};
use gpui_kit::prelude::*;
use gpui_kit::*;
use markdown::mdast::Node;
use threadbear_core::reducer::ImageRef;

pub(crate) struct Pictures;

#[derive(Clone)]
struct Picture {
    path: String,
    offset: usize,
}

impl MarkdownPlugin for Pictures {
    fn is_block(&self) -> bool {
        true
    }

    fn name(&self) -> &str {
        "reply-picture"
    }

    fn parse(&self, node: &Node, cx: &MarkdownParseContext<'_>) -> Option<MarkdownNode> {
        let Node::Paragraph(paragraph) = node else {
            return None;
        };
        let [Node::Image(image)] = paragraph.children.as_slice() else {
            return None;
        };
        let path = super::picture_path(&image.url).filter(|path| super::is_picture_file(path))?;
        let picture = Picture {
            path: path.to_string_lossy().into_owned(),
            offset: cx.offset() + node.position()?.start.offset,
        };
        let source = cx.node_source(node)?.to_owned();
        Some(
            MarkdownNode::new(self.name(), picture)
                .text(source.clone())
                .markdown(source)
                .accessibility_label(image.alt.clone()),
        )
    }

    fn render(&self, node: &MarkdownNode, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let Some(picture) = node.data::<Picture>() else {
            return div();
        };
        // Use the same budgeted decode as other reply pictures. Let the
        // frame set the height from the available width: the image element
        // alone reserves its full height even when its parent is narrower.
        let ImageSource::Custom(load) = super::file_picture(&picture.path) else {
            return div();
        };
        let Some(Ok(image)) = load(window, cx) else {
            return div();
        };
        let size = image.size(0);
        let width = size.width.0 as f32;
        let height = size.height.0 as f32;
        let path = picture.path.clone();
        let name = threadbear_core::highlights::last_component(&path).to_owned();
        let pressed = path.clone();
        let accent = style::accent(cx);
        // An overlay keeps the picture at its natural width and doesn't
        // reflow the rest of the reply when the stroke gets thicker.
        let frame = crate::highlights::tipped(
            div()
                .id(("reply-picture", picture.offset))
                .absolute()
                .inset_0()
                .rounded(px(8.))
                .border_1()
                .border_color(style::faint_text(cx))
                .hover(move |s| s.border_2().border_color(accent))
                .cursor_pointer()
                // A selection in the surrounding text would take focus from the viewer.
                .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                .on_mouse_down(MouseButton::Right, move |event, _, _| {
                    gpui_kit::base::text::note_pressed_image(pressed.clone().into(), event.position)
                }),
            format!("Enlarge {name}"),
        )
        .on_click(move |_, window, cx| {
            cx.stop_propagation();
            let picture = ImageRef::new(&path, "");
            window.defer(cx, move |window, cx| {
                crate::viewer::open_from_tile(&[picture], 0, None, window, cx)
            });
        });
        div().py(px(4.)).child(
            div()
                .relative()
                .w_full()
                .max_w(gpui_kit::px(width))
                .aspect_ratio(width / height)
                .child(
                    img(ImageSource::Render(image))
                        .id(("reply-picture-img", picture.offset))
                        .absolute()
                        .inset_0()
                        .size_full()
                        .rounded(px(8.))
                        .object_fit(ObjectFit::Contain),
                )
                .child(frame),
        )
    }
}
