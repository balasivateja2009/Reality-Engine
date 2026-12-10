#include "UI/REStartupMenuWidget.h"
#include "Core/REWorldTypes.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Text/STextBlock.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"

TSharedRef<SWidget> UREStartupMenuWidget::RebuildWidget()
{
    auto MakeBtn = [this](const FString& Label, const FString& Tpl) {
        return SNew(SButton)
            .Text(FText::FromString(Label))
            .OnClicked(FOnClicked::CreateLambda([this, Tpl]() { return SelectTemplate(Tpl); }));
    };
    return SNew(SBox).HAlign(HAlign_Center).VAlign(VAlign_Center)[
        SNew(SBorder).BorderBackgroundColor(REPalette::BgPrimary()).Padding(32.0f)[
            SNew(SVerticalBox)
            + SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 8)[SNew(STextBlock).Text(FText::FromString(TEXT("REALITY ENGINE 12.0")))]
            + SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 20)[SNew(STextBlock).Text(FText::FromString(TEXT("Immersive Scientifically Governed 3D Universe")))]
            + SVerticalBox::Slot().AutoHeight().Padding(4)[MakeBtn(TEXT("Enter Reality (Modern Scientific Sandbox)"), TEXT("modern_lab"))]
            + SVerticalBox::Slot().AutoHeight().Padding(4)[MakeBtn(TEXT("Create New Reality (Infinite Grid)"), TEXT("empty_grid"))]
            + SVerticalBox::Slot().AutoHeight().Padding(4)[MakeBtn(TEXT("Virtual Laboratory · Electrical Bench"), TEXT("electrical_lab"))]
            + SVerticalBox::Slot().AutoHeight().Padding(4)[MakeBtn(TEXT("Virtual Laboratory · Optical Bench"), TEXT("optical_lab"))]
            + SVerticalBox::Slot().AutoHeight().Padding(4)[MakeBtn(TEXT("Space Environment (N-Body Orbital Mechanics)"), TEXT("space"))]
            + SVerticalBox::Slot().AutoHeight().Padding(4)[MakeBtn(TEXT("Lunar Surface Laboratory (g = 1.62 m/s^2)"), TEXT("lunar"))]
        ]
    ];
}

FReply UREStartupMenuWidget::SelectTemplate(FString TemplateName)
{
    OnEnterWorld.ExecuteIfBound(TemplateName);
    RemoveFromParent();
    return FReply::Handled();
}
