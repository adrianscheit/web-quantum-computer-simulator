import { CommonModule } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DefaultGateComponent } from '../gate-select/default-gate/default-gate.component';
import { GateSelectComponent } from '../gate-select/gate-select.component';
import { GateViewComponent } from '../gate-view/gate-view.component';
import { GateComponent } from './gate/gate.component';

import { View2dComponent } from './view2d.component';

describe('View2dComponent', () => {
    let component: View2dComponent;
    let fixture: ComponentFixture<View2dComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [CommonModule],
            declarations: [View2dComponent, DefaultGateComponent, GateSelectComponent, GateViewComponent, GateComponent]
        }).compileComponents();

        fixture = TestBed.createComponent(View2dComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('should create', () => {
        expect(component).toBeTruthy();
    });
});
